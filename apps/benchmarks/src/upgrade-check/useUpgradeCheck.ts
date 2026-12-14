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

import { useEffect, useRef, useState } from 'react'
import { Platform } from 'react-native'
import {
    seedOf,
    useCreateAccount,
    whenAccountsHydrationSettled,
} from '@perawallet/wallet-core-accounts'
import { ALGORAND_CHAIN_ID } from '@perawallet/wallet-core-chain-algorand'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import {
    setMigrationOutcomeSink,
    toError,
    type MigrationOutcomeEvent,
} from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { runBenchBootstrap } from '../bootstrapSteps'
import {
    startFixtureNetwork,
    type FixtureNetwork,
} from '../network/fixtureNetwork'
import { checkLargeDatabase } from './largeDatabase'
import {
    findKeyValueProblems,
    observeTruncatedInstance,
    snapshotSeed,
} from './keyValueObservation'
import {
    clearPhase,
    readSeedSnapshot,
    writePhase,
    writeSeedSnapshot,
} from './phaseFile'
import {
    formatRecord,
    nextPhase,
    type UpgradeCheckPhase,
    type UpgradeCheckRecord,
} from './protocol'
import { emitRecord } from './recordChannel'
import {
    fixtureDatabasesFor,
    type FixturePlatform,
} from './releaseFixtureDatabases'
import {
    checkFromEmpty,
    checkFromFixture,
    resetDatabaseFile,
} from './sqliteChecks'
import { launchTruncation } from './truncateOnLaunch'

export type UseUpgradeCheckResult = {
    phase: UpgradeCheckPhase
    lines: string[]
    isFinished: boolean
}

type CreateHdWalletAccount = ReturnType<
    typeof useCreateAccount
>['createHdWalletAccount']

type Emit = (record: UpgradeCheckRecord) => void

const SENTINEL_KEY = 'upgrade-check/sentinel'
const SENTINEL_VALUE = 'kept'

// MMKV appends, so the pair written last is the one the torn tail of
// `mmkv.default` lands on, which leaves earlier pairs for recovery to keep.
const snapshotSeedWithTail = (): void => {
    getProvider().keyValueStorage.setItem(SENTINEL_KEY, SENTINEL_VALUE)
    writeSeedSnapshot(snapshotSeed())
}

const platformOf = (): FixturePlatform => {
    if (Platform.OS === 'ios' || Platform.OS === 'android') return Platform.OS
    throw new Error(
        `The upgrade check runs on iOS or Android, not ${Platform.OS}`,
    )
}

const mintWalletWithTwoAccounts = async (
    createHdWalletAccount: CreateHdWalletAccount,
): Promise<void> => {
    const first = await createHdWalletAccount({ account: 0, keyIndex: 0 })
    const seedId = seedOf(first)
    if (!seedId) throw new Error('The minted HD account has no seed')
    await createHdWalletAccount({ walletId: seedId, account: 1, keyIndex: 0 })
}

const runSqlitePhase = async (
    emit: Emit,
    createHdWalletAccount: CreateHdWalletAccount,
): Promise<void> => {
    const service = getProvider().database
    const platform = platformOf()

    emit(await checkFromEmpty(service))
    for (const fixture of fixtureDatabasesFor(platform)) {
        emit(await checkFromFixture(service, fixture))
    }
    emit(await checkLargeDatabase(service, platform))

    // The truncation phases start from a wallet on a clean file.
    await resetDatabaseFile(service)
    await runBenchBootstrap()
    await whenAccountsHydrationSettled()
    await mintWalletWithTwoAccounts(createHdWalletAccount)
    snapshotSeedWithTail()
}

const runTruncationPhase = async (
    phase: UpgradeCheckPhase,
    emit: Emit,
    events: readonly MigrationOutcomeEvent[],
    createHdWalletAccount: CreateHdWalletAccount,
): Promise<void> => {
    const seed = readSeedSnapshot()
    if (!seed) throw new Error('The sqlite phase left no seed snapshot')

    const observation = await observeTruncatedInstance(
        launchTruncation,
        seed,
        events,
    )
    const problems = findKeyValueProblems(observation)
    emit({
        event: 'case',
        phase,
        caseId: `kv/${observation.instanceId}`,
        passed: problems.length === 0,
        problems,
        detail: { ...observation, events: [...new Set(observation.events)] },
    })

    // Whatever the truncation left, the next phase needs keys to exist again.
    await mintWalletWithTwoAccounts(createHdWalletAccount)
    snapshotSeedWithTail()
}

const emitNetworkCase = (
    phase: UpgradeCheckPhase,
    network: FixtureNetwork,
    emit: Emit,
): void => {
    const unhandled = network.unhandledRequests()
    emit({
        event: 'case',
        phase,
        caseId: `network/${phase}`,
        passed: unhandled.length === 0,
        problems: unhandled.slice(0, 5).map(request => `unanswered ${request}`),
        detail: { requests: network.requestCount() },
    })
}

export const useUpgradeCheck = (): UseUpgradeCheckResult => {
    const scope = useSelectedScope(ALGORAND_CHAIN_ID)
    const { createHdWalletAccount } = useCreateAccount(scope)
    // The run starts once, from an effect: later renders replace the hook's
    // function with one that sees the keystore's newer key list.
    const latest = useRef(createHdWalletAccount)
    latest.current = createHdWalletAccount

    const [lines, setLines] = useState<string[]>([])
    const [isFinished, setIsFinished] = useState(false)
    const hasStarted = useRef(false)
    const { phase } = launchTruncation

    useEffect(() => {
        if (hasStarted.current) return
        hasStarted.current = true

        const emit: Emit = record => {
            emitRecord(record)
            setLines(previous => [...previous, formatRecord(record)])
        }
        const events: MigrationOutcomeEvent[] = []
        // Events from before the hook mounted wait in the shared buffer and arrive here.
        setMigrationOutcomeSink(event => events.push(event))
        const network = startFixtureNetwork()
        const mint: CreateHdWalletAccount = (...args) => latest.current(...args)

        const run = async (): Promise<void> => {
            try {
                if (phase === 'sqlite') await runSqlitePhase(emit, mint)
                else await runTruncationPhase(phase, emit, events, mint)
                emitNetworkCase(phase, network, emit)

                const next = nextPhase(phase)
                if (next) {
                    writePhase(next)
                    emit({ event: 'phase-done', phase, next })
                } else {
                    clearPhase()
                    emit({ event: 'done', phase })
                }
            } catch (error) {
                const { name, message } = toError(error)
                emit({ event: 'error', phase, message: `${name}: ${message}` })
            } finally {
                setIsFinished(true)
            }
        }
        void run()
    }, [phase])

    return { phase, lines, isFinished }
}
