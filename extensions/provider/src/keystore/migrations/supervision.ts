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
    type KeychainStorage,
} from '@algorandfoundation/react-native-keystore'
import {
    deleteVerified,
    type DeleteAuthorization,
    type MigrationCounts,
    type MigrationDeferReason,
    type MigrationOutcomeResult,
    type MigrationRefuseReason,
    type Optional,
    type ReadResult,
    type SecretProof,
    type VerifiedDeleteResult,
} from '@perawallet/wallet-core-shared'
import type { DeclinedRegister } from './declined'
import { carriesSecretName, wipeSecrets } from './canary13'
import {
    deferRevisionToNextLaunch,
    isRevisionDeferred,
} from './deferredRevisions'
import { isFlatCandidate } from './flatCandidate'
import { masterKeyDeferReason } from './keychainFault'
import { keystoreRevisionId } from './moduleIds'
import {
    dropsPlaintextSecret,
    flatRecordProofs,
    materialProofs,
    plaintextRecordProofs,
    type ProofContext,
} from './secretProofs'

export type SupervisionPolicy = {
    /** A master-key rejection or a thrown storage call defers the revision instead of letting the body decline records. */
    readonly classifyFaults: boolean
    /** `hold` defers the revision on a gate refusal; `classify` declines the record and keeps its copy. A transient refusal defers under either. */
    readonly onRefusal: 'hold' | 'classify'
    /** Counts `decrypt` rejections: one per flat record the body could not open. */
    readonly countUndecryptable: boolean
}

export const PREFLIGHT_SUPERVISION: SupervisionPolicy = {
    classifyFaults: false,
    onRefusal: 'hold',
    countUndecryptable: true,
}

/**
 * Preflight's policy, except that a refused delete declines the record. Only
 * for a revision whose refused copy nothing downstream reads: holding it would
 * defer every keystore migration on every launch for a copy no launch can
 * prove.
 */
export const SHADOW_RETIREMENT_SUPERVISION: SupervisionPolicy = {
    ...PREFLIGHT_SUPERVISION,
    onRefusal: 'classify',
}

export const REPAIRS_SUPERVISION: SupervisionPolicy = {
    classifyFaults: true,
    onRefusal: 'classify',
    countUndecryptable: false,
}

export type RevisionVerdict = {
    readonly result: MigrationOutcomeResult
    readonly counts?: Partial<MigrationCounts>
    /** Records a preflight body could not decrypt, reported one event each. */
    readonly undecryptable?: number
}

export type RevisionRun<Ctx> = (
    context: Ctx,
    utils: MigrationUtils,
) => Promise<RevisionVerdict>

type Hold =
    | {
          readonly kind: 'material'
          readonly key: string
          readonly value: string
      }
    | { readonly kind: 'flat'; readonly key: string; readonly value: string }
    | {
          readonly kind: 'record'
          readonly key: string
          readonly stored: string
          /** `''` is a removal. */
          readonly next: string
      }

type Note = {
    readonly op: 'record' | 'forget'
    readonly module: string
    readonly ids: readonly string[]
}

type Observation = {
    masterKeyError: Optional<{ readonly error: unknown }>
    storageThrew: boolean
    undecryptable: number
    readonly before: Map<string, Optional<string>>
    readonly holds: Map<string, Hold>
    readonly declinedIds: Set<string>
    readonly notes: Note[]
}

const idOf = (key: string): string => {
    if (key.startsWith(MATERIAL_PREFIX))
        return key.slice(MATERIAL_PREFIX.length)
    if (key.startsWith(METADATA_PREFIX))
        return key.slice(METADATA_PREFIX.length)
    return key
}

const carriesPlaintextSecret = (stored: string): boolean => {
    try {
        const record = decode(stored)
        try {
            return carriesSecretName(record)
        } finally {
            wipeSecrets(record)
        }
    } catch {
        // allow-swallow: an undecodable `k/` record reads as carrying no plaintext secret, so its removal is not held and a secret it held is lost
        return false
    }
}

/**
 * Reads and writes pass through to `raw`, except a mutation that would destroy
 * a secret copy: the body reads that key as removed (or rewritten) while the
 * device keeps the old value until the drain proves a replacement. A key the
 * run itself created is not a secret copy and goes at once, which is what
 * journal rollbacks do.
 */
const superviseStorage = (
    raw: KeychainStorage,
    state: Observation,
): KeychainStorage => {
    const guard = <T>(call: () => T): T => {
        try {
            return call()
        } catch (error) {
            state.storageThrew = true
            throw error
        }
    }

    const priorOf = (key: string): Optional<string> => {
        if (!state.before.has(key)) state.before.set(key, raw.getString(key))
        return state.before.get(key)
    }

    const hold = (held: Hold): void => {
        state.holds.set(held.key, held)
    }

    const overrides: Record<string, unknown> = {
        getString: (key: string): Optional<string> =>
            guard(() => {
                const held = state.holds.get(key)
                if (held === undefined) return raw.getString(key)
                return held.kind === 'record' && held.next !== ''
                    ? held.next
                    : undefined
            }),
        getAllKeys: (): string[] =>
            guard(() =>
                raw.getAllKeys().filter(key => {
                    const held = state.holds.get(key)
                    return (
                        held === undefined ||
                        (held.kind === 'record' && held.next !== '')
                    )
                }),
            ),
        set: (key: string, value: string): void =>
            guard(() => {
                priorOf(key)
                // A write over a held key is judged afresh against the device.
                state.holds.delete(key)
                const stored = raw.getString(key)
                if (
                    stored !== undefined &&
                    key.startsWith(METADATA_PREFIX) &&
                    dropsPlaintextSecret(idOf(key), stored, value)
                ) {
                    hold({ kind: 'record', key, stored, next: value })
                    return
                }
                raw.set(key, value)
            }),
        remove: (key: string): void =>
            guard(() => {
                const prior = priorOf(key)
                const stored = raw.getString(key)
                if (stored === undefined) {
                    state.holds.delete(key)
                    return
                }
                if (prior === undefined) {
                    state.holds.delete(key)
                    raw.remove(key)
                    return
                }
                if (key.startsWith(MATERIAL_PREFIX)) {
                    hold({ kind: 'material', key, value: stored })
                } else if (key.startsWith(METADATA_PREFIX)) {
                    if (carriesPlaintextSecret(stored)) {
                        hold({ kind: 'record', key, stored, next: '' })
                    } else {
                        state.holds.delete(key)
                        raw.remove(key)
                    }
                } else if (isFlatCandidate(key)) {
                    hold({ kind: 'flat', key, value: stored })
                } else {
                    state.holds.delete(key)
                    raw.remove(key)
                }
            }),
        removeAuthorized: (
            _authorization: DeleteAuthorization,
            key: string,
        ): void =>
            guard(() => {
                priorOf(key)
                state.holds.delete(key)
                raw.remove(key)
            }),
    }

    return new Proxy(raw, {
        get: (target, property) => {
            if (
                typeof property === 'string' &&
                Object.hasOwn(overrides, property)
            ) {
                return overrides[property]
            }
            const value: unknown = Reflect.get(target, property, target)
            return typeof value === 'function' ? value.bind(target) : value
        },
    })
}

const superviseDeclined = (
    real: DeclinedRegister,
    state: Observation,
): DeclinedRegister => ({
    read: module => real.read(module),
    record: (module, ids) => {
        for (const id of ids) state.declinedIds.add(id)
        state.notes.push({ op: 'record', module, ids })
    },
    forget: (module, ids) => {
        state.notes.push({ op: 'forget', module, ids })
    },
})

const superviseSubtle = (
    subtle: SubtleCrypto,
    state: Observation,
): SubtleCrypto =>
    new Proxy(subtle, {
        get: (target, property) => {
            const value: unknown = Reflect.get(target, property, target)
            if (typeof value !== 'function') return value
            if (property !== 'decrypt') return value.bind(target)
            return async (...args: unknown[]) => {
                try {
                    return await value.apply(target, args)
                } catch (error) {
                    state.undecryptable += 1
                    throw error
                }
            }
        },
    })

const superviseContext = <Ctx>(
    context: Ctx,
    policy: SupervisionPolicy,
    state: Observation,
): Ctx => {
    if (typeof context !== 'object' || context === null) return context

    const base = context as Record<string, unknown>
    const observed: Record<string, unknown> = { ...base }

    const read = base.masterKeyForRead
    if (typeof read === 'function') {
        observed.masterKeyForRead = async (...args: unknown[]) => {
            try {
                return await read.apply(base, args)
            } catch (error) {
                state.masterKeyError ??= { error }
                throw error
            }
        }
    }
    if (typeof base.storage === 'object' && base.storage !== null) {
        observed.storage = superviseStorage(
            base.storage as KeychainStorage,
            state,
        )
    }
    if (typeof base.declined === 'object' && base.declined !== null) {
        observed.declined = superviseDeclined(
            base.declined as DeclinedRegister,
            state,
        )
    }
    if (
        policy.countUndecryptable &&
        typeof base.subtle === 'object' &&
        base.subtle !== null
    ) {
        observed.subtle = superviseSubtle(base.subtle as SubtleCrypto, state)
    }
    return observed as Ctx
}

const transientReason = (
    refusal: MigrationRefuseReason,
): Optional<MigrationDeferReason> => {
    switch (refusal) {
        case 'source-unread':
        case 'replacement-unread': {
            return 'unavailable'
        }
        case 'proof-threw': {
            return 'unknown'
        }
        default: {
            return undefined
        }
    }
}

type Drain = {
    performed: number
    masterKeyError: Optional<{ readonly error: unknown }>
    deferral: Optional<MigrationDeferReason>
    refusals: MigrationRefuseReason[]
}

const proofsFor = (
    context: ProofContext,
    masterKey: Uint8Array,
    held: Hold,
): Promise<ReadResult<readonly SecretProof[]>> => {
    switch (held.kind) {
        case 'material': {
            return materialProofs(
                context,
                masterKey,
                idOf(held.key),
                held.value,
            )
        }
        case 'flat': {
            return flatRecordProofs(context, masterKey, held.key, held.value)
        }
        case 'record': {
            return plaintextRecordProofs(
                context,
                masterKey,
                idOf(held.key),
                held.stored,
                held.next,
            )
        }
    }
}

const drainHolds = async (
    raw: Record<string, unknown>,
    state: Observation,
    utils: MigrationUtils,
    policy: SupervisionPolicy,
): Promise<Drain> => {
    const drain: Drain = {
        performed: 0,
        masterKeyError: undefined,
        deferral: undefined,
        refusals: [],
    }
    const read = raw.masterKeyForRead
    const rawStorage = raw.storage as KeychainStorage
    if (typeof read !== 'function') {
        drain.deferral = 'unknown'
        return drain
    }

    let masterKey: Uint8Array
    try {
        masterKey = await read.apply(raw)
    } catch (error) {
        // allow-swallow: kept on `drain.masterKeyError`, which the caller reports
        drain.masterKeyError = { error }
        return drain
    }

    try {
        const proofContext: ProofContext = {
            storage: rawStorage,
            subtle: raw.subtle as SubtleCrypto,
        }
        for (const held of state.holds.values()) {
            const result: VerifiedDeleteResult = await deleteVerified({
                mechanism: 'keystore',
                migrationId: keystoreRevisionId(
                    utils.revision.module,
                    utils.revision.id,
                ),
                secrets: await proofsFor(proofContext, masterKey, held),
                remove: async () => {
                    if (held.kind === 'record' && held.next !== '') {
                        rawStorage.set(held.key, held.next)
                    } else {
                        rawStorage.remove(held.key)
                    }
                },
            })

            switch (result.outcome) {
                case 'applied':
                case 'skipped': {
                    drain.performed += 1
                    break
                }
                case 'failed': {
                    drain.deferral ??= 'write-failed'
                    break
                }
                case 'refused': {
                    drain.refusals.push(result.reason)
                    const transient = transientReason(result.reason)
                    if (transient !== undefined) drain.deferral ??= transient
                    else if (policy.onRefusal === 'classify') {
                        const id = idOf(held.key)
                        state.declinedIds.add(id)
                        state.notes.push({
                            op: 'record',
                            module: utils.revision.module,
                            ids: [id],
                        })
                    }
                    break
                }
            }
        }
    } finally {
        masterKey.fill(0)
    }
    return drain
}

const changedIds = (
    raw: Optional<KeychainStorage>,
    state: Observation,
): number => {
    if (raw === undefined) return 0
    const changed = new Set<string>()
    for (const [key, prior] of state.before) {
        try {
            if (raw.getString(key) !== prior) changed.add(idOf(key))
        } catch {
            // allow-swallow: an unreadable key is only left out of a telemetry count
        }
    }
    return changed.size
}

const applyNotes = (real: Optional<DeclinedRegister>, state: Observation) => {
    if (real === undefined) return
    for (const note of state.notes.filter(entry => entry.op === 'forget')) {
        real.forget(note.module, note.ids)
    }
    for (const note of state.notes.filter(entry => entry.op === 'record')) {
        real.record(note.module, note.ids)
    }
}

/**
 * Runs `migration.up` against an observed copy of its context and decides how
 * the revision ended. The body is not edited: a master-key or storage fault it
 * swallowed per record is seen here, and a delete of a secret copy waits until
 * the gate has proved its replacement.
 *
 * Each field of the context is observed only when it is present, so a `{}`
 * context runs as it is.
 */
export const superviseRevision =
    <Ctx>(
        migration: Migration<Ctx>,
        policy: SupervisionPolicy,
    ): RevisionRun<Ctx> =>
    async (context, utils) => {
        const state: Observation = {
            masterKeyError: undefined,
            storageThrew: false,
            undecryptable: 0,
            before: new Map(),
            holds: new Map(),
            declinedIds: new Set(),
            notes: [],
        }
        const raw =
            typeof context === 'object' && context !== null
                ? (context as Record<string, unknown>)
                : {}
        const rawStorage = raw.storage as Optional<KeychainStorage>
        const realDeclined = raw.declined as Optional<DeclinedRegister>
        const { module, id } = utils.revision
        const defer = () => deferRevisionToNextLaunch(module, id)

        const verdict = (
            result: MigrationOutcomeResult,
            extra: Partial<MigrationCounts> = {},
        ): RevisionVerdict => ({
            result,
            counts: {
                changed: changedIds(rawStorage, state),
                declined: state.declinedIds.size,
                deferred: 0,
                refused: 0,
                ...extra,
            },
            ...(policy.countUndecryptable
                ? { undecryptable: state.undecryptable }
                : {}),
        })

        const deferredVerdict = (
            reason: MigrationDeferReason,
            notPerformed: number,
        ): RevisionVerdict => {
            const dropped = state.declinedIds.size
            state.holds.clear()
            state.notes.length = 0
            return verdict(
                { outcome: 'deferred', reason },
                { declined: 0, deferred: dropped + notPerformed },
            )
        }

        try {
            await migration.up(superviseContext(context, policy, state), utils)
        } catch (error) {
            state.holds.clear()
            if (!policy.classifyFaults) throw error
            defer()
            return verdict(
                { outcome: 'failed', reason: 'threw' },
                { failed: 1 },
            )
        }

        // Preflight keeps a master-key failure it swallowed (a fresh install
        // reads as missing), but a fault that dropped a held delete or a
        // buffered note would ledger work that never happened.
        const lostWork = policy.classifyFaults
            ? state.masterKeyError !== undefined || state.storageThrew
            : state.storageThrew ||
              (state.masterKeyError !== undefined && state.holds.size > 0)
        if (lostWork) {
            defer()
            return deferredVerdict(
                state.masterKeyError === undefined
                    ? 'unavailable'
                    : masterKeyDeferReason(state.masterKeyError.error),
                state.holds.size,
            )
        }

        let drain: Optional<Drain>
        if (state.holds.size > 0) {
            drain = await drainHolds(raw, state, utils, policy)
        }
        const heldCount = state.holds.size
        state.holds.clear()
        const notPerformed = heldCount - (drain?.performed ?? 0)

        const drainFailed =
            drain?.masterKeyError !== undefined || drain?.deferral !== undefined
        if (drainFailed || isRevisionDeferred(module, id)) {
            const cause = state.masterKeyError ?? drain?.masterKeyError
            defer()
            return deferredVerdict(
                cause === undefined
                    ? (drain?.deferral ?? 'unknown')
                    : masterKeyDeferReason(cause.error),
                notPerformed,
            )
        }

        const refusals = drain?.refusals ?? []
        if (policy.onRefusal === 'hold' && refusals.length > 0) {
            defer()
            return verdict(
                { outcome: 'refused', reason: refusals[0] },
                { refused: refusals.length },
            )
        }

        applyNotes(realDeclined, state)
        const result = verdict(
            { outcome: 'applied' },
            { refused: refusals.length },
        )
        const counts = result.counts!
        const isQuiet =
            counts.changed === 0 &&
            counts.declined === 0 &&
            counts.refused === 0
        return isQuiet
            ? {
                  ...result,
                  result: { outcome: 'skipped', reason: 'nothing-to-do' },
              }
            : result
    }
