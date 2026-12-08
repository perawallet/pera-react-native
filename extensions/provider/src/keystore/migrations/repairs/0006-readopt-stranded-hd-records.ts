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
import type { Optional } from '@perawallet/wallet-core-shared'
import type { PeraMigrationContext } from '../types'
import { safeErrorMessage, safeWarn } from '../safeLog'
import {
    liftSecrets,
    normalizeCanary13Record,
    wipeSecrets,
    type Canary13Record,
    type LiftedMaterial,
} from '../canary13'
import { createJournal, holdsSameMaterial, sealAndVerify } from '../sealing'
import { isFlatCandidate } from '../flatCandidate'
import { deferRevisionToNextLaunch } from '../deferredRevisions'
import { migration as mintPasskeyMainKey } from './0003-mint-passkey-main-key'

type Stranded = {
    storageKey: string
    record: Canary13Record
    own: Uint8Array
}

const metadataOf = (record: { metadata?: unknown }): Record<string, unknown> =>
    record.metadata && typeof record.metadata === 'object'
        ? (record.metadata as Record<string, unknown>)
        : {}

/** The record's own top-level material, when that is the only secret it carries. */
const soleOwnMaterial = (
    record: Canary13Record,
    storageKey: string,
): Optional<Uint8Array> => {
    const own = record.privateKey ?? record.seed
    if (!(own instanceof Uint8Array)) return undefined
    const lifted: LiftedMaterial[] = []
    liftSecrets(record, storageKey, lifted)
    if (lifted.length !== 1 || lifted[0].bytes !== own) return undefined
    return own
}

/** A BIP39 wallet root; an algo25 `seed` is not one, and its child would stay stranded. */
const isHdRoot = (record: Canary13Record): boolean =>
    record.type === 'hd-root-key' ||
    (record.type === 'seed' && metadataOf(record).scheme === 'bip39')

const isEntropyRecord = (record: Canary13Record): boolean => {
    const meta = metadataOf(record)
    return (
        record.type === 'secret-key' &&
        meta.entropyKey === true &&
        typeof meta.parentKeyId === 'string'
    )
}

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
 * Splits one stranded record into `m/` + `k/` and drops the flat copy.
 *
 * Copy, verify, delete: the flat record is the only copy until both buckets
 * read back, so any failure restores every key this call touched.
 */
const adopt = async (
    context: PeraMigrationContext,
    masterKey: Uint8Array,
    { storageKey, record, own }: Stranded,
): Promise<Optional<string>> => {
    const { storage } = context
    const journal = createJournal(storage)
    const materialKey = MATERIAL_PREFIX + storageKey
    const metadataKey = METADATA_PREFIX + storageKey

    try {
        if (storage.getString(materialKey) !== undefined) {
            // An orphaned `m/` with the same bytes is this record's own half;
            // different bytes means two keys claim one id, so leave both.
            if (
                !(await holdsSameMaterial(context, masterKey, materialKey, own))
            ) {
                return 'm/ already holds different material'
            }
        } else {
            journal.track(materialKey)
            await sealAndVerify(context, masterKey, materialKey, own)
        }

        const { privateKey: _privateKey, seed: _seed, ...rest } = record
        const { metadata } = normalizeCanary13Record({
            record: { ...rest, id: storageKey } as Canary13Record,
            hasMaterial: true,
        })
        journal.set(metadataKey, serializeKey(metadata))

        const written = storage.getString(metadataKey)
        if (written === undefined || decode(written).id !== storageKey) {
            throw new Error('metadata did not read back')
        }
    } catch (error) {
        journal.rollback()
        return safeErrorMessage(error)
    }

    try {
        storage.remove(storageKey)
    } catch {
        // `k/` now shadows the flat copy, so a leftover is inert.
    }
    return undefined
}

/**
 * Re-adopts the HD wallet records upstream's `adopt-flat-records` skipped.
 *
 * That revision ledgers itself done whatever happened to each record: a failed
 * write, an unopenable seal, or, on builds without `WithPeraKeystorePreflight`'s
 * deferral (7.1.x included), a falsey Keychain read all leave records at their
 * bare id, which the engine never lists. A wallet whose root survived but whose entropy child did not can sign
 * on Algorand yet cannot show its recovery phrase or derive EVM keys; one whose
 * root was stranded too has no visible key at all. The bytes are still on disk.
 *
 * Narrowed to what that loses: seed-bearing roots and BIP39 entropy children.
 * iOS passkey credentials live at their bare id on purpose, and other records
 * have their own passes. An entropy record is taken only under a root that is
 * visible and has no entropy child yet, so it can never shadow or duplicate a
 * live one.
 *
 * A master key that cannot be read defers the revision rather than ledgering
 * it, since ledgering on a falsey read is the very failure being repaired.
 */
export const migration: Migration<PeraMigrationContext> = {
    id: 6,
    name: 'readopt-stranded-hd-records',
    up: async (
        context: PeraMigrationContext,
        utils: MigrationUtils,
    ): Promise<void> => {
        const { storage, subtle } = context

        let candidates: string[]
        try {
            candidates = storage.getAllKeys().filter(isFlatCandidate)
        } catch {
            return
        }
        if (candidates.length === 0) return

        let masterKey: Uint8Array
        try {
            masterKey = await context.masterKeyForRead()
        } catch (error) {
            safeWarn(
                `[provider] readopt-stranded-hd-records: deferred, master key unreadable: ${safeErrorMessage(error)}`,
            )
            deferRevisionToNextLaunch(utils.revision.module, utils.revision.id)
            return
        }
        utils.secrets.put('keystore-master-key', masterKey)

        const untouched: string[] = []
        const opened: Canary13Record[] = []
        let adoptedAny = false

        try {
            await utils.secrets.use('keystore-master-key', async unlocked => {
                const roots: Stranded[] = []
                const entropies: Stranded[] = []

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

                    const isRoot = isHdRoot(record)
                    if (!isRoot && !isEntropyRecord(record)) continue

                    const own = soleOwnMaterial(record, storageKey)
                    if (own === undefined) continue

                    if (storage.getString(METADATA_PREFIX + storageKey)) {
                        continue
                    }
                    if (record.id !== undefined && record.id !== storageKey) {
                        untouched.push(storageKey)
                        continue
                    }

                    ;(isRoot ? roots : entropies).push({
                        storageKey,
                        record,
                        own,
                    })
                }

                const take = async (stranded: Stranded): Promise<boolean> => {
                    const failure = await adopt(context, unlocked, stranded)
                    if (failure === undefined) {
                        adoptedAny = true
                        return true
                    }
                    untouched.push(stranded.storageKey)
                    safeWarn(
                        `[provider] readopt-stranded-hd-records: entry ${stranded.storageKey} left flat: ${failure}`,
                    )
                    return false
                }

                for (const root of roots) await take(root)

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
            })
        } finally {
            for (const record of opened) wipeSecrets(record)
            utils.secrets.wipe('keystore-master-key')
        }

        context.declined.record(utils.revision.module, untouched)

        if (untouched.length > 0) {
            utils.log?.warn(
                `Left ${untouched.length} stranded HD record(s) flat`,
                { entries: untouched },
                utils.revision.module,
            )
        }

        // `0003` ran earlier this launch, while the entropy was still invisible,
        // and is ledgered. It is idempotent and picks its root deterministically,
        // so re-running it gives a recovered wallet its passkey main key now.
        if (adoptedAny) await mintPasskeyMainKey.up(context, utils)
    },
}
