/*
 Copyright 2022-2026 Pera Wallet, LDA
 Licensed under the Apache License, Version 2.0 (the "License");
 you may not use this file except in compliance with the License.
 You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0
 Unless required by applicable law or agreed to in writing, software
 distributed under the License is distributed on an "AS IS" BASIS,
 WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 See the License for the specific language governing permissions and
 limitations under the License
 */

import type {
    Migration,
    MigrationUtils,
} from '@algorandfoundation/provider-migrations'
import {
    MATERIAL_PREFIX,
    METADATA_PREFIX,
    decode,
    openData,
    serializeKey,
} from '@algorandfoundation/react-native-keystore'
import { deleteVerified, type Optional } from '@perawallet/wallet-core-shared'
import type { PeraMigrationContext } from '../types'
import { safeErrorMessage, safeWarn } from '../safeLog'
import {
    canonicalMaterial,
    carriesSecretName,
    normalizeCanary13Record,
    recognizedNestedShape,
    wipeSecrets,
    type Canary13Record,
} from '../canary13'
import {
    createJournal,
    holdsSameMaterial,
    sealAndVerify,
    wipeBytes,
} from '../sealing'
import { isFlatCandidate } from '../flatCandidate'
import { deferRevisionToNextLaunch } from '../deferredRevisions'
import { keystoreRevisionId } from '../moduleIds'
import {
    isEntropyRecord,
    isHdRoot,
    isPasskeyCredentialRecord,
    metadataOf,
    soleOwnMaterial,
} from '../recordKinds'
import {
    flatRecordProofs,
    openSealedMaterial,
    removeAuthorized,
} from '../secretProofs'
import { equalBytes } from '../xhdRoot'
import { migration as mintPasskeyMainKey } from './0003-mint-passkey-main-key'

type Stranded = {
    storageKey: string
    sealed: string
    record: Canary13Record
    /** Set for the own-material shape. */
    own?: Uint8Array
    /** Set for the nested-child shape. */
    rootId?: string
}

type Adoption = 'adopted' | 'declined' | 'deferred'

const listedRecords = (
    storage: PeraMigrationContext['storage'],
): Canary13Record[] =>
    storage
        .getAllKeys()
        .filter(key => key.startsWith(METADATA_PREFIX))
        .flatMap(key => {
            try {
                return [decode(storage.getString(key)!) as Canary13Record]
            } catch {
                return []
            }
        })

/**
 * The `k/` metadata a stranded record becomes. Own material is returned beside
 * it when its encoding had to change.
 */
const metadataFor = (
    stranded: Stranded,
): { metadata: Canary13Record; material?: Uint8Array } => {
    const { storageKey, record, own, rootId } = stranded

    if (own !== undefined) {
        const { privateKey: _privateKey, seed: _seed, ...rest } = record
        return normalizeCanary13Record({
            record: { ...rest, id: storageKey } as Canary13Record,
            material: own,
            hasMaterial: true,
        })
    }

    if (rootId !== undefined) {
        const { rootKey: _rootKey, ...rest } = metadataOf(record)
        return normalizeCanary13Record({
            record: {
                ...record,
                id: storageKey,
                metadata: {
                    ...rest,
                    parentKeyId:
                        (rest.parentKeyId as Optional<string>) ?? rootId,
                    storage: 'none',
                },
            } as Canary13Record,
            hasMaterial: false,
        })
    }

    return normalizeCanary13Record({
        record: {
            ...record,
            id: storageKey,
            metadata: { ...metadataOf(record), storage: 'none' },
        } as Canary13Record,
        hasMaterial: false,
    })
}

// Must not reject `up`: a failed rollback leaves an orphaned `m/` that holds
// this record's own key, which the next run adopts.
const rollBack = (journal: ReturnType<typeof createJournal>): void => {
    try {
        journal.rollback()
    } catch (error) {
        safeWarn(
            `[provider] readopt-stranded-records: rollback failed, leaving disk state as-is: ${safeErrorMessage(error)}`,
        )
    }
}

/**
 * Splits one stranded record into `m/` + `k/`, then drops the flat copy only
 * once the gate has proved it unseals to the same key. Any refusal or failure
 * restores every key this call touched.
 */
const adopt = async (
    context: PeraMigrationContext,
    masterKey: Uint8Array,
    utils: MigrationUtils,
    stranded: Stranded,
): Promise<Adoption> => {
    const { storage } = context
    const { storageKey, record, own } = stranded
    const journal = createJournal(storage)
    const materialKey = MATERIAL_PREFIX + storageKey
    const metadataKey = METADATA_PREFIX + storageKey

    let material: Optional<Uint8Array>
    try {
        const built = metadataFor(stranded)
        material = built.material

        if (own !== undefined) {
            const type = String(record.type)
            const existing = await openSealedMaterial(
                context,
                masterKey,
                storageKey,
            )
            if (existing.status === 'failed') {
                return existing.reason === 'unavailable'
                    ? 'deferred'
                    : 'declined'
            }
            if (existing.status === 'read') {
                // An orphaned `m/` with the same key is this record's own
                // half; a different one means two keys claim one id.
                const theirs = canonicalMaterial(type, existing.value)
                const ours = canonicalMaterial(type, own)
                try {
                    if (!equalBytes(theirs, ours)) return 'declined'
                } finally {
                    wipeBytes(theirs)
                    wipeBytes(ours)
                    wipeBytes(existing.value)
                }
            }

            const sealing = material ?? own
            if (
                !(await holdsSameMaterial(
                    context,
                    masterKey,
                    materialKey,
                    sealing,
                ))
            ) {
                journal.track(materialKey)
                await sealAndVerify(context, masterKey, materialKey, sealing)
            }
        }

        journal.set(metadataKey, serializeKey(built.metadata))
        const written = storage.getString(metadataKey)
        if (written === undefined || decode(written).id !== storageKey) {
            throw new Error('metadata did not read back')
        }
    } catch (error) {
        rollBack(journal)
        safeWarn(
            `[provider] readopt-stranded-records: entry ${storageKey} left flat: ${safeErrorMessage(error)}`,
        )
        return 'declined'
    } finally {
        wipeBytes(material)
    }

    const result = await deleteVerified({
        mechanism: 'keystore',
        migrationId: keystoreRevisionId(
            utils.revision.module,
            utils.revision.id,
        ),
        secrets: await flatRecordProofs(
            context,
            masterKey,
            storageKey,
            stranded.sealed,
        ),
        remove: async authorization =>
            removeAuthorized(authorization, storage, storageKey),
    })

    if (result.outcome === 'applied' || result.outcome === 'skipped') {
        return 'adopted'
    }
    rollBack(journal)
    return result.outcome === 'refused' &&
        (result.reason === 'mismatch' || result.reason === 'no-replacement')
        ? 'declined'
        : 'deferred'
}

/**
 * Re-adopts the flat records upstream's `adopt-flat-records` stranded, of every
 * kind. 0006 took only HD roots and entropy children, so an algo25 key or any
 * other stranded record stayed invisible with its bytes still on disk.
 *
 * Own-material records come first, then entropy children (only under a visible
 * root with no entropy child yet), then nested-only children, then records
 * with no secret at all. A record sealed under another key, an iOS passkey
 * credential (which lives at its bare id on purpose), and one that already has
 * a `k/` are left alone without a note.
 *
 * A master key that cannot be read defers the revision before anything is
 * written.
 */
export const migration: Migration<PeraMigrationContext> = {
    id: 9,
    name: 'readopt-stranded-records',
    up: async (
        context: PeraMigrationContext,
        utils: MigrationUtils,
    ): Promise<void> => {
        const { storage, subtle } = context
        const defer = () =>
            deferRevisionToNextLaunch(utils.revision.module, utils.revision.id)

        let candidates: string[]
        try {
            candidates = storage.getAllKeys().filter(isFlatCandidate)
        } catch {
            defer()
            return
        }
        if (candidates.length === 0) return

        let masterKey: Uint8Array
        try {
            masterKey = await context.masterKeyForRead()
        } catch (error) {
            safeWarn(
                `[provider] readopt-stranded-records: deferred, master key unreadable: ${safeErrorMessage(error)}`,
            )
            defer()
            return
        }
        utils.secrets.put('keystore-master-key', masterKey)

        const untouched: string[] = []
        const opened: Canary13Record[] = []
        let adoptedStructure = false
        let isDeferred = false

        try {
            await utils.secrets.use('keystore-master-key', async unlocked => {
                const owned: Stranded[] = []
                const entropies: Stranded[] = []
                const nested: Stranded[] = []
                const bare: Stranded[] = []

                for (const storageKey of candidates) {
                    const sealed = storage.getString(storageKey)
                    if (sealed === undefined) continue

                    let record: Canary13Record
                    try {
                        record = decode(
                            await openData(subtle, unlocked, sealed),
                        ) as Canary13Record
                    } catch {
                        continue
                    }
                    opened.push(record)

                    if (storage.getString(METADATA_PREFIX + storageKey)) {
                        continue
                    }
                    if (isPasskeyCredentialRecord(record)) continue
                    if (record.id !== undefined && record.id !== storageKey) {
                        untouched.push(storageKey)
                        continue
                    }

                    const own = soleOwnMaterial(record, storageKey)
                    if (own !== undefined) {
                        // liftSecrets skips a secret-named container, so one
                        // beside the own material would reach plaintext k/.
                        const {
                            privateKey: _key,
                            seed: _seed,
                            ...rest
                        } = record
                        if (carriesSecretName(rest)) {
                            untouched.push(storageKey)
                            continue
                        }
                        const stranded = { storageKey, sealed, record, own }
                        ;(isEntropyRecord(record) ? entropies : owned).push(
                            stranded,
                        )
                        continue
                    }
                    if (!carriesSecretName(record)) {
                        bare.push({ storageKey, sealed, record })
                        continue
                    }

                    const shape = recognizedNestedShape(record)
                    if (
                        shape !== undefined &&
                        storage.getString(MATERIAL_PREFIX + shape.rootId) !==
                            undefined
                    ) {
                        nested.push({
                            storageKey,
                            sealed,
                            record,
                            rootId: shape.rootId,
                        })
                        continue
                    }
                    untouched.push(storageKey)
                }

                const take = async (stranded: Stranded): Promise<boolean> => {
                    if (isDeferred) return false
                    const outcome = await adopt(
                        context,
                        unlocked,
                        utils,
                        stranded,
                    )
                    if (outcome === 'adopted') {
                        adoptedStructure ||=
                            isHdRoot(stranded.record) ||
                            isEntropyRecord(stranded.record)
                        return true
                    }
                    if (outcome === 'deferred') {
                        isDeferred = true
                        defer()
                        return false
                    }
                    untouched.push(stranded.storageKey)
                    return false
                }

                for (const stranded of owned) await take(stranded)

                const listed = listedRecords(storage)
                const visibleRoots = new Set(
                    listed.filter(isHdRoot).map(key => key.id),
                )
                const rootsWithEntropy = new Set(
                    listed
                        .filter(isEntropyRecord)
                        .map(key => metadataOf(key).parentKeyId as string),
                )

                for (const entropy of entropies) {
                    const parentKeyId = metadataOf(entropy.record)
                        .parentKeyId as string
                    if (
                        !visibleRoots.has(parentKeyId) ||
                        rootsWithEntropy.has(parentKeyId)
                    ) {
                        untouched.push(entropy.storageKey)
                        continue
                    }
                    if (await take(entropy)) rootsWithEntropy.add(parentKeyId)
                }

                for (const stranded of nested) await take(stranded)
                for (const stranded of bare) await take(stranded)
            })
        } catch (error) {
            safeWarn(
                `[provider] readopt-stranded-records: deferred: ${safeErrorMessage(error)}`,
            )
            isDeferred = true
            defer()
        } finally {
            for (const record of opened) wipeSecrets(record)
            utils.secrets.wipe('keystore-master-key')
        }

        context.declined.record(utils.revision.module, untouched)

        if (untouched.length > 0) {
            utils.log?.warn(
                `Left ${untouched.length} stranded record(s) flat`,
                { entries: untouched },
                utils.revision.module,
            )
        }

        // 0003 ran earlier this launch while the entropy was still invisible and
        // is ledgered. It is idempotent and picks its root deterministically,
        // so re-running it gives a recovered wallet its passkey main key now.
        if (adoptedStructure && !isDeferred) {
            await mintPasskeyMainKey.up(context, utils)
        }
    },
}
