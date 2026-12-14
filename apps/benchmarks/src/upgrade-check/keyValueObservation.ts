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

import { Directory, File, Paths } from 'expo-file-system'
import { createMMKV } from 'react-native-mmkv'
import {
    reconcileAccountsAndKeys,
    useAccountsStore,
    whenAccountsHydrationSettled,
} from '@perawallet/wallet-core-accounts'
import {
    migrationGroupingKey,
    migrationId,
    toError,
    type MigrationOutcomeEvent,
} from '@perawallet/wallet-core-shared'
import { getKeystoreStore } from '@perawallet/wallet-extension-provider'
import { runBenchBootstrap } from '../bootstrapSteps'
import type { SeedSnapshot } from './phaseFile'
import type { TruncationRecord } from './keyValueTruncation'
import type { LaunchTruncation } from './truncateOnLaunch'

const KEYSTORE_ID = 'keystore'
const DEFAULT_ID = 'mmkv.default'

/** The event `docs/MIGRATIONS.md` (Key-value file) says a damaged `mmkv.default` reports. */
export const PRESERVED_DEFAULT_EVENT = migrationGroupingKey({
    mechanism: 'persisted-store',
    migrationId: migrationId(`key-value-file/${DEFAULT_ID}`),
    operation: 'run',
    outcome: 'deferred',
    reason: 'corrupt',
})

export type KeyValueObservation = {
    instanceId: string
    truncation: TruncationRecord
    pairsBefore: number
    pairsAfter: number
    accountsBefore: number
    accountsAfter: number
    keysBefore: number
    keysAfter: number
    preservedCopies: number
    /** `migrationGroupingKey` of every outcome the launch reported. */
    events: string[]
    /** `'ok'`, or the name of what the bootstrap threw. */
    bootstrap: string
    reconcile: { foundAccounts: number; keylessAccounts: number } | 'deferred'
}

/** Only after the app's own wiring opened the instance: MMKV hands back the open one. */
export const countPairs = (instanceId: string): number =>
    createMMKV({ id: instanceId }).getAllKeys().length

export const snapshotSeed = (): SeedSnapshot => ({
    pairs: {
        [KEYSTORE_ID]: countPairs(KEYSTORE_ID),
        [DEFAULT_ID]: countPairs(DEFAULT_ID),
    },
    accounts: useAccountsStore.getState().accounts.length,
    keys: getKeystoreStore().state.keys.length,
})

const countPreservedCopies = (instanceId: string): number => {
    const directory = new Directory(Paths.document, 'mmkv', 'preserved')
    if (!directory.exists) return 0
    return directory
        .list()
        .filter(
            entry =>
                entry instanceof File &&
                entry.name.startsWith(`${instanceId}.`) &&
                !entry.name.endsWith('.crc'),
        ).length
}

/**
 * What the app does with the damaged instance: its pairs as MMKV opened them,
 * then the boot decisions (bootstrap, accounts, keys, reconcile) that pick the
 * screen. Recorded, not judged: `findKeyValueProblems` judges only the claims
 * the doc makes.
 */
export const observeTruncatedInstance = async (
    launch: LaunchTruncation,
    seed: SeedSnapshot,
    events: readonly MigrationOutcomeEvent[],
): Promise<KeyValueObservation> => {
    const { truncation } = launch
    if (!truncation) {
        throw new Error(
            `The file was not truncated: ${launch.error ?? 'truncateOnLaunch did not run'}`,
        )
    }
    const { instanceId } = truncation
    const pairsAfter = countPairs(instanceId)

    let bootstrap = 'ok'
    let undecodableKeyRecordCount = 0
    try {
        const result = await runBenchBootstrap()
        undecodableKeyRecordCount = result.failedDecodeIds.length
    } catch (error) {
        bootstrap = toError(error).name
    }
    await whenAccountsHydrationSettled()

    const reconciliation =
        bootstrap === 'ok'
            ? await reconcileAccountsAndKeys({ undecodableKeyRecordCount })
            : undefined

    return {
        instanceId,
        truncation,
        pairsBefore: seed.pairs[instanceId] ?? 0,
        pairsAfter,
        accountsBefore: seed.accounts,
        accountsAfter: useAccountsStore.getState().accounts.length,
        keysBefore: seed.keys,
        keysAfter: getKeystoreStore().state.keys.length,
        preservedCopies: countPreservedCopies(instanceId),
        events: events.map(migrationGroupingKey),
        bootstrap,
        reconcile: reconciliation
            ? {
                  foundAccounts: reconciliation.foundAccounts.length,
                  keylessAccounts: reconciliation.keylessAccountIds.length,
              }
            : 'deferred',
    }
}

/** The claims `docs/MIGRATIONS.md` (Key-value file) makes for each kind of instance. */
export const findKeyValueProblems = (
    observation: KeyValueObservation,
): string[] => {
    const { instanceId, truncation, pairsAfter, preservedCopies, events } =
        observation
    const problems: string[] = []
    if (truncation.bytesAfter >= truncation.bytesBefore) {
        problems.push('the data file was not shortened')
    }
    if (instanceId === KEYSTORE_ID) {
        if (pairsAfter !== 0) {
            problems.push(
                `keystore reads back ${pairsAfter} pairs, the doc says empty`,
            )
        }
        if (preservedCopies !== 0) {
            problems.push(
                `keystore left ${preservedCopies} preserved copies, the doc says none`,
            )
        }
    } else if (instanceId === DEFAULT_ID) {
        if (preservedCopies < 1) {
            problems.push('mmkv.default left no preserved copy')
        }
        if (!events.includes(PRESERVED_DEFAULT_EVENT)) {
            problems.push('mmkv.default reported no deferred/corrupt event')
        }
        if (pairsAfter < 1) {
            problems.push('mmkv.default kept no pair after recovery')
        }
    } else {
        problems.push(`unknown instance ${instanceId}`)
    }
    return problems
}
