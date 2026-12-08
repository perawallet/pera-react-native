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
import { base64 } from '@scure/base'
import {
    generateOrderedUniqueId,
    type Optional,
} from '@perawallet/wallet-core-shared'
import type { PeraMigrationContext } from '../types'
import { safeErrorMessage, safeWarn } from '../safeLog'
import { wipeSecrets, type Canary13Record } from '../canary13'
import { createJournal, sealAndVerify, wipeBytes } from '../sealing'
import { isFlatCandidate } from '../flatCandidate'
import { deferRevisionToNextLaunch } from '../deferredRevisions'
import { bip39SeedFromEntropy } from '../../shims/secp256k1/bip39Seed'
import { equalBytes, xhdRootFromSeed } from '../xhdRoot'
import { migration as mintPasskeyMainKey } from './0003-mint-passkey-main-key'

const XHD_ROOT_LENGTH = 96

/** Record types whose material can be BIP39 entropy; upstream's own `seed` holds entropy, Pera's holds the XHD root. */
const ENTROPY_BEARING_TYPES: ReadonlySet<string> = new Set([
    'secret-key',
    'seed',
    'hd-seed',
])

type Listed = { storageKey: string; record: Canary13Record }

type Root = {
    id: string
    material: Uint8Array
    /** Entropy children that don't open, or open to bytes that don't derive this root. */
    staleChildren: Listed[]
}

const metadataOf = (record: { metadata?: unknown }): Record<string, unknown> =>
    record.metadata && typeof record.metadata === 'object'
        ? (record.metadata as Record<string, unknown>)
        : {}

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

const isEntropyLength = (bytes: Uint8Array): boolean =>
    bytes.length >= 16 && bytes.length <= 32 && bytes.length % 4 === 0

const listRecords = (storage: PeraMigrationContext['storage']): Listed[] =>
    storage
        .getAllKeys()
        .filter(key => key.startsWith(METADATA_PREFIX))
        .flatMap(key => {
            try {
                return [
                    {
                        storageKey: key.slice(METADATA_PREFIX.length),
                        record: decode(
                            storage.getString(key)!,
                        ) as Canary13Record,
                    },
                ]
            } catch {
                return []
            }
        })

const openMaterial = async (
    { storage, subtle }: PeraMigrationContext,
    masterKey: Uint8Array,
    storageKey: string,
): Promise<Optional<Uint8Array>> => {
    const sealed = storage.getString(MATERIAL_PREFIX + storageKey)
    if (sealed === undefined) return undefined
    try {
        return base64.decode(await openData(subtle, masterKey, sealed))
    } catch {
        return undefined
    }
}

/** The XHD root `entropy` derives, or `undefined` for bytes that are not BIP39 entropy. */
const rootOf = async (
    subtle: SubtleCrypto,
    entropy: Uint8Array,
): Promise<Optional<Uint8Array>> => {
    if (!isEntropyLength(entropy)) return undefined
    let seed: Optional<Uint8Array>
    try {
        seed = await bip39SeedFromEntropy(subtle, entropy)
        return xhdRootFromSeed(seed)
    } catch {
        return undefined
    } finally {
        wipeBytes(seed)
    }
}

const derivesRoot = async (
    subtle: SubtleCrypto,
    entropy: Uint8Array,
    rootMaterial: Uint8Array,
): Promise<boolean> => {
    const derived = await rootOf(subtle, entropy)
    if (derived === undefined) return false
    try {
        return equalBytes(derived, rootMaterial)
    } finally {
        wipeBytes(derived)
    }
}

/** Keeps the record and its `parentKeyId` (so removing the wallet still sweeps it) but takes it out of the entropy lookup. */
const retired = (record: Canary13Record): Canary13Record => {
    const { entropyKey: _entropyKey, ...rest } = metadataOf(record)
    return { ...record, metadata: { ...rest, staleEntropyKey: true } }
}

/** Every material that could be a lost copy of some wallet's entropy: listed, orphaned `m/`, and flat records. */
const collectCandidates = async (
    context: PeraMigrationContext,
    masterKey: Uint8Array,
    listed: readonly Listed[],
): Promise<Uint8Array[]> => {
    const { storage, subtle } = context
    const candidates: Uint8Array[] = []
    const keep = (bytes: Optional<Uint8Array>): void => {
        if (bytes === undefined) return
        if (isEntropyLength(bytes)) candidates.push(bytes)
        else wipeBytes(bytes)
    }

    const listedKeys = new Set(listed.map(entry => entry.storageKey))
    for (const { storageKey, record } of listed) {
        if (!ENTROPY_BEARING_TYPES.has(record.type)) continue
        keep(await openMaterial(context, masterKey, storageKey))
    }

    for (const key of storage.getAllKeys()) {
        if (key.startsWith(MATERIAL_PREFIX)) {
            const storageKey = key.slice(MATERIAL_PREFIX.length)
            if (!listedKeys.has(storageKey)) {
                keep(await openMaterial(context, masterKey, storageKey))
            }
            continue
        }
        if (!isFlatCandidate(key)) continue
        const sealed = storage.getString(key)
        if (sealed === undefined) continue
        let record: Optional<Canary13Record>
        try {
            record = decode(
                await openData(subtle, masterKey, sealed),
            ) as Canary13Record
            const own = record.privateKey ?? record.seed
            if (own instanceof Uint8Array) keep(Uint8Array.from(own))
        } catch {
            // Not a record this key opens; nothing to recover from it.
        } finally {
            if (record !== undefined) wipeSecrets(record)
        }
    }

    return candidates
}

/**
 * Writes a verified entropy child for `root` and retires its stale ones in one
 * journaled step, so a failure leaves the store exactly as it was.
 */
const relink = async (
    context: PeraMigrationContext,
    masterKey: Uint8Array,
    root: Root,
    entropy: Optional<Uint8Array>,
): Promise<Optional<string>> => {
    const { storage } = context
    const journal = createJournal(storage)
    try {
        if (entropy !== undefined) {
            const id = generateOrderedUniqueId()
            journal.track(MATERIAL_PREFIX + id)
            await sealAndVerify(
                context,
                masterKey,
                MATERIAL_PREFIX + id,
                entropy,
            )
            journal.set(
                METADATA_PREFIX + id,
                serializeKey({
                    id,
                    type: 'secret-key',
                    algorithm: 'raw',
                    extractable: false,
                    keyUsages: [],
                    metadata: {
                        storage: 'bytes',
                        name: 'Secret',
                        parentKeyId: root.id,
                        entropyKey: true,
                    },
                    version: 1,
                } as Canary13Record),
            )
            const written = storage.getString(METADATA_PREFIX + id)
            if (written === undefined || decode(written).id !== id) {
                throw new Error('metadata did not read back')
            }
        }
        for (const stale of root.staleChildren) {
            journal.set(
                METADATA_PREFIX + stale.storageKey,
                serializeKey(retired(stale.record)),
            )
        }
    } catch (error) {
        journal.rollback()
        return safeErrorMessage(error)
    }
    return undefined
}

/**
 * Links every Universal Wallet root to an entropy record that verifiably
 * belongs to it, wherever the bytes survived: listed but unlinked, `m/` without
 * `k/`, flat, or linked to another root, all of which `0006`'s metadata match
 * misses. A candidate is linked only when its BIP39 seed reproduces the root's
 * XHD material exactly. Stale children are retired only once a verified one
 * exists, so an unrecoverable wallet is left as found for the in-app repair.
 */
export const migration: Migration<PeraMigrationContext> = {
    id: 7,
    name: 'relink-hd-entropy-by-derivation',
    up: async (
        context: PeraMigrationContext,
        utils: MigrationUtils,
    ): Promise<void> => {
        const { storage, subtle } = context

        let listed: Listed[]
        try {
            listed = listRecords(storage)
        } catch {
            return
        }
        const rootEntries = listed.filter(
            ({ storageKey, record }) =>
                isHdRoot(record) &&
                (record.id === undefined || record.id === storageKey),
        )
        if (rootEntries.length === 0) return

        let masterKey: Uint8Array
        try {
            masterKey = await context.masterKeyForRead()
        } catch (error) {
            safeWarn(
                `[provider] relink-hd-entropy-by-derivation: deferred, master key unreadable: ${safeErrorMessage(error)}`,
            )
            deferRevisionToNextLaunch(utils.revision.module, utils.revision.id)
            return
        }
        utils.secrets.put('keystore-master-key', masterKey)

        const roots: Root[] = []
        const unrecovered: string[] = []

        try {
            await utils.secrets.use('keystore-master-key', async unlocked => {
                const needEntropy: Root[] = []

                for (const { storageKey } of rootEntries) {
                    const material = await openMaterial(
                        context,
                        unlocked,
                        storageKey,
                    )
                    // An unreadable or non-XHD root can't vouch for any entropy; leave its wallet alone.
                    if (material === undefined) continue
                    if (material.length !== XHD_ROOT_LENGTH) {
                        wipeBytes(material)
                        continue
                    }
                    const root: Root = {
                        id: storageKey,
                        material,
                        staleChildren: [],
                    }
                    roots.push(root)

                    let hasValidChild = false
                    for (const child of listed) {
                        if (!isEntropyRecord(child.record)) continue
                        if (metadataOf(child.record).parentKeyId !== root.id) {
                            continue
                        }
                        const bytes = await openMaterial(
                            context,
                            unlocked,
                            child.storageKey,
                        )
                        const isValid =
                            bytes !== undefined &&
                            (await derivesRoot(subtle, bytes, material))
                        wipeBytes(bytes)
                        if (isValid) hasValidChild = true
                        else root.staleChildren.push(child)
                    }

                    if (!hasValidChild) {
                        needEntropy.push(root)
                    } else if (root.staleChildren.length > 0) {
                        const failure = await relink(
                            context,
                            unlocked,
                            root,
                            undefined,
                        )
                        if (failure !== undefined) {
                            safeWarn(
                                `[provider] relink-hd-entropy-by-derivation: stale children of ${root.id} left linked: ${failure}`,
                            )
                        }
                    }
                }

                if (needEntropy.length === 0) return

                const candidates = await collectCandidates(
                    context,
                    unlocked,
                    listed,
                )
                try {
                    for (const candidate of candidates) {
                        if (needEntropy.length === 0) break
                        const derived = await rootOf(subtle, candidate)
                        if (derived === undefined) continue
                        try {
                            for (const root of [...needEntropy]) {
                                if (!equalBytes(derived, root.material))
                                    continue
                                const failure = await relink(
                                    context,
                                    unlocked,
                                    root,
                                    candidate,
                                )
                                if (failure !== undefined) {
                                    safeWarn(
                                        `[provider] relink-hd-entropy-by-derivation: entropy for ${root.id} not written: ${failure}`,
                                    )
                                    continue
                                }
                                needEntropy.splice(needEntropy.indexOf(root), 1)
                            }
                        } finally {
                            wipeBytes(derived)
                        }
                    }
                } finally {
                    for (const candidate of candidates) wipeBytes(candidate)
                }

                for (const root of needEntropy) unrecovered.push(root.id)
            })
        } finally {
            for (const root of roots) wipeBytes(root.material)
            utils.secrets.wipe('keystore-master-key')
        }

        context.declined.record(utils.revision.module, unrecovered)

        if (unrecovered.length > 0) {
            utils.log?.warn(
                `${unrecovered.length} Universal Wallet root(s) still have no readable entropy`,
                { entries: unrecovered },
                utils.revision.module,
            )
        }

        // Unconditional, not only after a relink: a deferring `0003` re-queues this revision, whose re-run finds the entropy already linked.
        // `0003` aborts from plaintext `k/` when a main key exists or no root has entropy, so this costs nothing otherwise.
        await mintPasskeyMainKey.up(context, utils)
    },
}
