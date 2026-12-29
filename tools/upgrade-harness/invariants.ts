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
    BootOutput,
    BootRequest,
} from '../../apps/mobile/src/__upgrade__/bootContract.js'
import { accountsOf } from '../release-fixtures/accountKinds.js'
import type { AccountKind } from '../release-fixtures/drivers/contract.js'
import type { CapturedSnapshot } from '../release-fixtures/snapshot.js'
import { advancedMarkers } from './markers.js'
import { diffSnapshots, isVolatile, removedSecretIds } from './stateDiff.js'
import { recordKindsOf, summarizeSnapshot } from './summary.js'
import type { UpgradeSummary } from './summary.js'

export type UpgradeInvariant =
    | 'boots'
    | 'same-accounts'
    | 'still-signs'
    | 'proved-deletes'
    | 'outcome-reported'
    | 'second-boot-idempotent'

/** The invariants one boot can be judged on; the other compares two boots. */
export type BootInvariant = Exclude<UpgradeInvariant, 'second-boot-idempotent'>

export const INVARIANT_TEXT: Record<UpgradeInvariant, string> = {
    boots: 'the app boots',
    'same-accounts':
        'the same set of accounts with the same addresses and kinds',
    'still-signs': 'every account that could sign before signs after',
    'proved-deletes': 'no secret deleted without a gate event carrying proof',
    'outcome-reported': 'every mechanism emitted an outcome event',
    'second-boot-idempotent': 'a second boot changes nothing',
}

export interface InvariantViolation {
    invariant: UpgradeInvariant
    kind: AccountKind | 'unattributed'
    detail: string
}

export interface BootResult {
    request: BootRequest
    /** The stored state the boot left, read from its dump. */
    state: CapturedSnapshot
    output: BootOutput
}

export const ALL_INVARIANTS: readonly BootInvariant[] = [
    'boots',
    'same-accounts',
    'still-signs',
    'proved-deletes',
    'outcome-reported',
]

// A crashed boot leaves the seed as its state, so a set with nothing to sign
// passes every other check.
const boots = (boot: BootResult): InvariantViolation[] =>
    boot.output.initError === null
        ? []
        : [
              {
                  invariant: 'boots',
                  kind: 'unattributed',
                  detail: boot.output.initError,
              },
          ]

const sameAccounts = (
    before: UpgradeSummary,
    boot: BootResult,
): InvariantViolation[] => {
    const violations: InvariantViolation[] = []
    const after = accountsOf(boot.state)
    const keyOf = (account: { address: string; kind: AccountKind }): string =>
        `${account.address}:${account.kind}`
    const afterKeys = new Set(after.map(keyOf))
    const beforeKeys = new Set(before.accounts.map(keyOf))
    for (const account of before.accounts) {
        if (!afterKeys.has(keyOf(account))) {
            violations.push({
                invariant: 'same-accounts',
                kind: account.kind,
                detail: `${account.address} is not stored after the boot`,
            })
        }
    }
    for (const account of after) {
        if (!beforeKeys.has(keyOf(account))) {
            violations.push({
                invariant: 'same-accounts',
                kind: account.kind,
                detail: `${account.address} is stored after the boot but was not before`,
            })
        }
    }
    return violations
}

const stillSigns = (
    before: UpgradeSummary,
    boot: BootResult,
): InvariantViolation[] => {
    const { initError, signed } = boot.output
    const why = (reason: string | null | undefined): string =>
        initError ?? reason ?? 'no signing result'
    const violations: InvariantViolation[] = []
    for (const account of before.accounts.filter(held => held.canSign)) {
        const check = signed.find(
            candidate =>
                candidate.target.subject === 'account' &&
                candidate.target.address === account.address,
        )
        if (initError !== null || check?.outcome !== 'confirmed') {
            violations.push({
                invariant: 'still-signs',
                kind: account.kind,
                detail: `${account.address}: ${why(check?.reason)}`,
            })
        }
    }
    for (const credentialId of before.passkeyIds) {
        const check = signed.find(
            candidate =>
                candidate.target.subject === 'passkey' &&
                candidate.target.credentialId === credentialId,
        )
        if (initError !== null || check?.outcome !== 'confirmed') {
            violations.push({
                invariant: 'still-signs',
                kind: 'passkey',
                detail: `${credentialId}: ${why(check?.reason)}`,
            })
        }
    }
    return violations
}

const provedDeletes = (
    before: UpgradeSummary,
    seed: CapturedSnapshot,
    boot: BootResult,
): InvariantViolation[] => {
    const removed = removedSecretIds(seed, boot.state)
    const proved = boot.output.events
        .filter(
            event =>
                event.operation === 'delete' && event.outcome === 'applied',
        )
        .reduce((sum, event) => sum + (event.proved ?? 0), 0)
    if (removed.length <= proved) return []
    // A proof carries a count and no ids, so every kind among the removed is suspect.
    const byKind = new Map<InvariantViolation['kind'], string[]>()
    for (const id of removed) {
        const kind = before.secretKinds[id] ?? 'unattributed'
        byKind.set(kind, [...(byKind.get(kind) ?? []), id])
    }
    return [...byKind].map(([kind, ids]) => ({
        invariant: 'proved-deletes',
        kind,
        detail: `${removed.length} secrets removed, ${proved} proved; of this kind: ${ids.join(', ')}`,
    }))
}

const outcomeReported = (
    seed: CapturedSnapshot,
    boot: BootResult,
): InvariantViolation[] => {
    const runs = boot.output.events.filter(event => event.operation === 'run')
    return advancedMarkers(seed, boot.state)
        .filter(
            marker =>
                !runs.some(
                    event =>
                        event.mechanism === marker.mechanism &&
                        (marker.migrationId === null ||
                            event.migrationId === marker.migrationId),
                ),
        )
        .map(marker => ({
            invariant: 'outcome-reported' as const,
            kind: 'unattributed' as const,
            detail: `${marker.mechanism} ${marker.migrationId ?? 'migration'} advanced with no run event`,
        }))
}

export const checkBoot = (input: {
    before: UpgradeSummary
    seed: CapturedSnapshot
    boot: BootResult
    invariants: readonly BootInvariant[]
}): InvariantViolation[] => {
    const { before, seed, boot, invariants } = input
    return invariants.flatMap(invariant => {
        switch (invariant) {
            case 'boots': {
                return boots(boot)
            }
            case 'same-accounts': {
                return sameAccounts(before, boot)
            }
            case 'still-signs': {
                return stillSigns(before, boot)
            }
            case 'proved-deletes': {
                return provedDeletes(before, seed, boot)
            }
            case 'outcome-reported': {
                return outcomeReported(seed, boot)
            }
        }
    })
}

const KEY_RECORD_LOCATION = /^mmkv\/keystore\/(?:[km]\/)?(.+)$/

export const checkSecondBoot = (input: {
    first: BootResult
    second: BootResult
}): InvariantViolation[] => {
    const { first, second } = input
    // The second state too, for a record the second boot added.
    const kinds = {
        ...recordKindsOf(second.state),
        ...recordKindsOf(first.state),
    }
    const changed = diffSnapshots(first.state, second.state)
        .filter(({ location }) => !isVolatile(location))
        .map(({ location, change }): InvariantViolation => {
            const recordId = KEY_RECORD_LOCATION.exec(location)?.[1]
            return {
                invariant: 'second-boot-idempotent',
                kind:
                    (recordId === undefined ? undefined : kinds[recordId]) ??
                    'unattributed',
                detail: `${location} was ${change}`,
            }
        })
    return [
        ...checkBoot({
            before: summarizeSnapshot(first.state),
            seed: first.state,
            boot: second,
            invariants: ALL_INVARIANTS,
        }),
        ...changed,
    ]
}

export const formatViolation = (
    setId: string,
    violation: InvariantViolation,
): string =>
    `${setId}: ${INVARIANT_TEXT[violation.invariant]}: ${violation.kind}: ${violation.detail}`
