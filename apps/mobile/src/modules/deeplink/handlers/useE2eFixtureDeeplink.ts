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

import { useCallback, useEffect } from 'react'
import { LogBox } from 'react-native'
import { Decimal } from 'decimal.js'
import { useQueryClient } from '@tanstack/react-query'

import {
    addressOn,
    useHasAccounts,
    useSelectedAccount,
} from '@perawallet/wallet-core-accounts'
import {
    type ChainScope,
    type WalletMode,
} from '@perawallet/wallet-core-chain-contract'
import {
    useNetworkStore,
    useSelectedScope,
} from '@perawallet/wallet-core-chain-shared'
import {
    type Contact,
    replaceAllContacts,
} from '@perawallet/wallet-core-contacts'
import { useMigrationGateStore } from '@perawallet/wallet-core-migrate'
import { useRemoteConfigOverrides } from '@perawallet/wallet-core-remote-config'
import { logger } from '@perawallet/wallet-core-shared'
import {
    deleteTransactionsForAccount,
    invalidateTransactionQueriesForAddresses,
    upsertTransactions,
    type TransactionHistoryItem,
} from '@perawallet/wallet-core-transactions'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { useBottomSheetStore } from '@modules/bottom-sheet'
import { navigationRef } from '@routes/navigationRef'

import {
    CONTACT_ADDRESS,
    LOOK_ALIKE_ADDRESS,
    LOOK_ALIKE_TRANSACTION_ID,
} from './e2eLookAlike'
import {
    E2E_STRESS_CONTACT_COUNTS,
    type E2eStressContactCount,
} from '../e2e-fixture-names'
import type { DevE2eFixtureDeeplink, E2eFixtureName } from '../types'
import {
    plantPera6Data,
    resetPera6Data,
    type SetConfigOverride,
    type SettleMigrationGate,
} from './e2ePera6Fixtures'
import {
    snapshotOnNextState,
    startNavTracer,
    traceSnapshot,
} from './e2eNavTracer'

const READY_TIMEOUT_MS = 3000

type NetworkFixture = 'testnet' | 'mainnet'

const NETWORK_MODES: Record<NetworkFixture, WalletMode> = {
    testnet: 'developer',
    mainnet: 'live',
}

const isNetworkFixture = (name: E2eFixtureName): name is NetworkFixture =>
    name in NETWORK_MODES

type Pera6Fixture = 'pera6-import' | 'pera6-reset'

const isPera6Fixture = (name: E2eFixtureName): name is Pera6Fixture =>
    name === 'pera6-import' || name === 'pera6-reset'

// A failed plant is traced rather than thrown, so the harness sees why the import never starts.
const applyPera6Fixture = async (
    fixture: Pera6Fixture,
    setConfigOverride: SetConfigOverride,
    settleMigrationGate: SettleMigrationGate,
): Promise<void> => {
    try {
        if (fixture === 'pera6-reset') {
            await resetPera6Data(setConfigOverride)
            traceSnapshot('fixture:pera6-reset')
            return
        }
        const result = await plantPera6Data(
            setConfigOverride,
            settleMigrationGate,
        )
        traceSnapshot(
            result === 'applied'
                ? 'fixture:pera6-import'
                : 'fixture:pera6-import:unavailable',
        )
    } catch (error) {
        logger.error('[e2e] Pera 6 fixture failed', { error })
        traceSnapshot(`fixture:${fixture}:failed`)
    }
}

export type E2eFixtureDeeplinkHandler = (
    deeplink: Pick<DevE2eFixtureDeeplink, 'fixture'>,
) => void

type HistoryFixture = 'history-look-alike' | 'history-clear'

const isHistoryFixture = (name: E2eFixtureName): name is HistoryFixture =>
    name === 'history-look-alike' || name === 'history-clear'

const CONTACT_ONE: Contact[] = [
    {
        id: 'e2e-fixture-contact',
        name: 'AutoTestContact',
        addresses: { algorand: CONTACT_ADDRESS },
    },
]

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

// No checksum, like the mock contacts: the contact UI only formats and truncates
// the address. The index sits in the low digits so every address differs.
const syntheticAddress = (index: number): string => {
    let digits = ''
    let rest = index
    do {
        digits = BASE32[rest % 32] + digits
        rest = Math.floor(rest / 32)
    } while (rest > 0)
    return digits.padStart(58, 'A')
}

const stressContacts = (count: number): Contact[] =>
    Array.from({ length: count }, (_, index) => ({
        id: `e2e-stress-contact-${index}`,
        name: `Stress contact ${index}`,
        addresses: { algorand: syntheticAddress(index) },
    }))

const STRESS_FIXTURE_CONTACTS = Object.fromEntries(
    E2E_STRESS_CONTACT_COUNTS.map(count => [
        `contacts-${count}`,
        stressContacts(count),
    ]),
) as Record<`contacts-${E2eStressContactCount}`, Contact[]>

// e2e/resources/contacts.resource mirrors these values; change both together.
const FIXTURE_CONTACTS: Record<
    Exclude<
        E2eFixtureName,
        'home' | HistoryFixture | NetworkFixture | Pera6Fixture
    >,
    Contact[]
> = {
    ...STRESS_FIXTURE_CONTACTS,
    'contacts-empty': [],
    'contacts-one': CONTACT_ONE,
}

// A worthless payment from a look-alike of the fixture contact: the shape
// History marks as suspected address poisoning.
const buildLookAlikeTransfer = (receiver: string): TransactionHistoryItem => ({
    id: LOOK_ALIKE_TRANSACTION_ID,
    txType: 'pay',
    sender: LOOK_ALIKE_ADDRESS,
    assetSender: null,
    receiver,
    confirmedRound: 1,
    roundTime: 1_700_000_000,
    interpretedMeaning: null,
    fee: new Decimal(1000),
    amount: new Decimal(0),
    asset: null,
    balanceImpacts: [],
    chainData: null,
})

const seedLookAlikeHistory = async (
    receiver: string,
    scope: ChainScope,
): Promise<void> => {
    replaceAllContacts(CONTACT_ONE)
    await upsertTransactions({
        items: [buildLookAlikeTransfer(receiver)],
        accountAddress: receiver,
        scope,
    })
}

// Every network's rows for the account: the cache refills from the indexer on
// the next sync, so only the planted ones are lost for good.
const clearHistory = (address: string): Promise<void> =>
    deleteTransactionsForAccount({ accountAddress: address })

/**
 * `home` lands on Home and leaves data alone; the contacts fixtures replace
 * contacts wholesale and land on the contacts list. `history-look-alike` also
 * replaces contacts, with the fixture contact its look-alike imitates;
 * `history-clear` drops the selected account's cached History. Both land on Home. Either way the back stack is
 * fresh and no sheet is open, so a test starts from the same screen whatever the
 * last one left up.
 * Those do nothing without a wallet: TabBar only exists once an account does,
 * and resetting onto it anyway yields a state no user can reach. Creating the
 * wallet stays a UI journey so this hook never touches key material.
 * `testnet` and `mainnet` are the exception: they switch every chain to its
 * default test or live network and stay on the current screen, so an import
 * from Welcome can find accounts that only exist on testnet. Remove All
 * Accounts also restores the build's default network.
 * `pera6-import` and `pera6-reset` also work with no wallet and stay on the
 * screen: they have the native migration simulator plant or remove Pera 6 data,
 * so the next launch meets the import.
 */
export const useE2eFixtureDeeplink = (): E2eFixtureDeeplinkHandler => {
    const hasAccounts = useHasAccounts()
    const selectedAccount = useSelectedAccount()
    const scope = useSelectedScope(ALGORAND_CHAIN_ID)
    const queryClient = useQueryClient()
    const setMode = useNetworkStore(state => state.setMode)
    const { setConfigOverride } = useRemoteConfigOverrides()
    const setMigrationStatus = useMigrationGateStore(state => state.setStatus)

    useEffect(startNavTracer, [])

    return useCallback(
        ({ fixture }) => {
            if (isNetworkFixture(fixture)) {
                setMode(NETWORK_MODES[fixture])
                // No navigation follows, so the harness's applied marker is logged here.
                traceSnapshot(`fixture:${fixture}`)
                return
            }
            if (isPera6Fixture(fixture)) {
                void applyPera6Fixture(fixture, setConfigOverride, () =>
                    setMigrationStatus({ needsMigration: false }),
                )
                return
            }
            if (!hasAccounts) return
            const address = selectedAccount
                ? addressOn(selectedAccount, scope)
                : undefined
            if (isHistoryFixture(fixture) && !address) return
            // A dev client's LogBox toast sits over bottom-anchored buttons;
            // the errors still reach Metro.
            LogBox.ignoreAllLogs()
            // Sheets live above navigation, so a reset alone leaves the last
            // test's sheet up to swallow the next tap.
            useBottomSheetStore.getState().dismissAll()
            if (isHistoryFixture(fixture) && address) {
                // History's query never goes stale, so the DB write alone would
                // leave a screen that already read the account showing the old rows.
                const apply = (
                    fixture === 'history-look-alike'
                        ? seedLookAlikeHistory(address, scope)
                        : clearHistory(address)
                ).then(() =>
                    invalidateTransactionQueriesForAddresses(
                        queryClient,
                        [address],
                        scope,
                    ),
                )
                void apply
                    .catch(error =>
                        logger.warn('e2e fixture: history step failed', {
                            error,
                        }),
                    )
                    .then(() => resetWhenReady(fixture))
                return
            }
            resetWhenReady(fixture)
        },
        [
            hasAccounts,
            selectedAccount,
            scope,
            queryClient,
            setMode,
            setConfigOverride,
            setMigrationStatus,
        ],
    )
}

// Navigation can be briefly unready (a theme switch remounts the container);
// dropping the fixture then would leave the test on the previous screen.
const resetWhenReady = (
    fixture: Exclude<E2eFixtureName, NetworkFixture | Pera6Fixture>,
    waitedMs = 0,
): void => {
    if (!navigationRef.isReady()) {
        if (waitedMs < READY_TIMEOUT_MS) {
            setTimeout(() => resetWhenReady(fixture, waitedMs + 100), 100)
        }
        return
    }
    // A fresh key remounts the tab shell, which also closes the account
    // drawer: its open state is local to the shell, not in navigation.
    const tabBar = { name: 'TabBar', key: `TabBar-e2e-${Date.now()}` }
    snapshotOnNextState(`fixture:${fixture}`)
    if (fixture === 'home' || isHistoryFixture(fixture)) {
        navigationRef.reset({ index: 0, routes: [tabBar] })
        return
    }
    replaceAllContacts(FIXTURE_CONTACTS[fixture])
    navigationRef.reset({
        index: 1,
        routes: [
            tabBar,
            {
                name: 'Contacts',
                state: { routes: [{ name: 'ContactsList' }] },
            },
        ],
    })
}
