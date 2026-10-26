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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import type { Contact } from '@perawallet/wallet-core-contacts'

const {
    mockReplaceAllContacts,
    mockReset,
    mockIsReady,
    mockHasAccounts,
    mockDismissAll,
    mockSetMode,
    mockTraceSnapshot,
    mockSelectedAccount,
    mockAddressOn,
    mockUpsertTransactions,
    mockDeleteTransactionsForAccount,
    mockInvalidate,
    mockQueryClient,
    mockPlantPera6Data,
    mockSetMigrationStatus,
    mockResetPera6Data,
    mockLoggerError,
    mockSetConfigOverride,
} = vi.hoisted(() => ({
    mockSelectedAccount: vi.fn(() => ({ id: 'selected' }) as unknown),
    mockAddressOn: vi.fn((): string | undefined => 'SELECTEDADDRESS'),
    mockUpsertTransactions: vi.fn(async () => undefined),
    mockDeleteTransactionsForAccount: vi.fn(async () => undefined),
    mockInvalidate: vi.fn(),
    mockQueryClient: { name: 'query-client' },
    mockSetConfigOverride: vi.fn(),
    mockPlantPera6Data: vi.fn(),
    mockSetMigrationStatus: vi.fn(),
    mockResetPera6Data: vi.fn(),
    mockLoggerError: vi.fn(),
    mockSetMode: vi.fn(),
    mockTraceSnapshot: vi.fn(),
    mockReplaceAllContacts: vi.fn(),
    mockHasAccounts: vi.fn(() => true),
    mockDismissAll: vi.fn(),
    mockReset: vi.fn(),
    mockIsReady: vi.fn(() => true),
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useHasAccounts: mockHasAccounts,
    useSelectedAccount: mockSelectedAccount,
    addressOn: mockAddressOn,
}))

const SELECTED_SCOPE = { chainId: 'algorand', networkId: 'testnet' }

vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useNetworkStore: (
        select: (state: { setMode: typeof mockSetMode }) => unknown,
    ) => select({ setMode: mockSetMode }),
    useSelectedScope: () => SELECTED_SCOPE,
}))

vi.mock('@perawallet/wallet-core-transactions', () => ({
    upsertTransactions: mockUpsertTransactions,
    deleteTransactionsForAccount: mockDeleteTransactionsForAccount,
    invalidateTransactionQueriesForAddresses: mockInvalidate,
}))

vi.mock('@tanstack/react-query', () => ({
    useQueryClient: () => mockQueryClient,
}))

vi.mock('@perawallet/wallet-core-contacts', () => ({
    replaceAllContacts: mockReplaceAllContacts,
}))

vi.mock('@perawallet/wallet-core-remote-config', () => ({
    useRemoteConfigOverrides: () => ({
        setConfigOverride: mockSetConfigOverride,
    }),
}))

vi.mock('@perawallet/wallet-core-migrate', () => ({
    useMigrationGateStore: (
        select: (state: {
            setStatus: typeof mockSetMigrationStatus
        }) => unknown,
    ) => select({ setStatus: mockSetMigrationStatus }),
}))

vi.mock('@perawallet/wallet-core-shared', () => ({
    logger: { warn: vi.fn(), error: mockLoggerError },
}))

vi.mock('../e2ePera6Fixtures', () => ({
    plantPera6Data: mockPlantPera6Data,
    resetPera6Data: mockResetPera6Data,
}))

vi.mock('react-native', () => ({
    LogBox: { ignoreAllLogs: vi.fn() },
}))

vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheetStore: { getState: () => ({ dismissAll: mockDismissAll }) },
}))

vi.mock('../e2eNavTracer', () => ({
    startNavTracer: vi.fn(),
    snapshotOnNextState: vi.fn(),
    traceSnapshot: mockTraceSnapshot,
}))

vi.mock('@routes/navigationRef', () => ({
    navigationRef: { reset: mockReset, isReady: mockIsReady },
}))

import {
    CONTACT_ADDRESS,
    LOOK_ALIKE_ADDRESS,
    LOOK_ALIKE_TRANSACTION_ID,
} from '../e2eLookAlike'
import { useE2eFixtureDeeplink } from '../useE2eFixtureDeeplink'

describe('useE2eFixtureDeeplink', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockIsReady.mockReturnValue(true)
        mockHasAccounts.mockReturnValue(true)
        mockAddressOn.mockReturnValue('SELECTEDADDRESS')
    })

    it('changes nothing before a wallet exists', () => {
        mockHasAccounts.mockReturnValue(false)
        const { result } = renderHook(() => useE2eFixtureDeeplink())

        result.current({ fixture: 'contacts-one' })

        expect(mockReplaceAllContacts).not.toHaveBeenCalled()
        expect(mockReset).not.toHaveBeenCalled()
    })

    it('empties contacts and lands on the contacts list', () => {
        const { result } = renderHook(() => useE2eFixtureDeeplink())

        result.current({ fixture: 'contacts-empty' })

        expect(mockDismissAll).toHaveBeenCalled()
        expect(mockReplaceAllContacts).toHaveBeenCalledWith([])
        expect(mockReset).toHaveBeenCalledWith({
            index: 1,
            routes: [
                { name: 'TabBar', key: expect.stringMatching(/^TabBar-e2e-/) },
                {
                    name: 'Contacts',
                    state: { routes: [{ name: 'ContactsList' }] },
                },
            ],
        })
    })

    it('seeds exactly one contact', () => {
        const { result } = renderHook(() => useE2eFixtureDeeplink())

        result.current({ fixture: 'contacts-one' })

        expect(mockReplaceAllContacts).toHaveBeenCalledWith([
            {
                id: 'e2e-fixture-contact',
                name: 'AutoTestContact',
                addresses: {
                    algorand:
                        'CBLWUBRWCWNKZ2Y2Q5HFKN7XISNBVAN47422MZOKH5OGCZ3H5JYLTDPLOA',
                },
            },
        ])
    })

    it.each([50, 250, 500, 1000] as const)(
        'seeds %i distinct contacts and lands on the contacts list',
        count => {
            const { result } = renderHook(() => useE2eFixtureDeeplink())

            result.current({ fixture: `contacts-${count}` })

            const contacts = mockReplaceAllContacts.mock
                .calls[0][0] as Contact[]
            expect(contacts).toHaveLength(count)
            expect(new Set(contacts.map(c => c.id)).size).toBe(count)
            expect(new Set(contacts.map(c => c.addresses.algorand)).size).toBe(
                count,
            )
            expect(
                contacts.every(c => c.addresses.algorand?.length === 58),
            ).toBe(true)
            expect(mockReset).toHaveBeenCalledWith(
                expect.objectContaining({ index: 1 }),
            )
        },
    )

    it('lands on Home without touching contacts', () => {
        const { result } = renderHook(() => useE2eFixtureDeeplink())

        result.current({ fixture: 'home' })

        expect(mockDismissAll).toHaveBeenCalled()
        expect(mockReplaceAllContacts).not.toHaveBeenCalled()
        expect(mockReset).toHaveBeenCalledWith({
            index: 0,
            routes: [
                { name: 'TabBar', key: expect.stringMatching(/^TabBar-e2e-/) },
            ],
        })
    })

    it('applies the fixture once navigation becomes ready', () => {
        vi.useFakeTimers()
        mockIsReady.mockReturnValue(false)
        const { result } = renderHook(() => useE2eFixtureDeeplink())

        result.current({ fixture: 'contacts-empty' })
        expect(mockReset).not.toHaveBeenCalled()

        mockIsReady.mockReturnValue(true)
        vi.advanceTimersByTime(100)

        expect(mockReset).toHaveBeenCalled()
        vi.useRealTimers()
    })

    it('changes nothing while navigation is not mounted yet', () => {
        // The retry timer would otherwise outlive this test and reset navigation in a later one.
        vi.useFakeTimers()
        mockIsReady.mockReturnValue(false)
        const { result } = renderHook(() => useE2eFixtureDeeplink())

        result.current({ fixture: 'contacts-empty' })

        expect(mockReplaceAllContacts).not.toHaveBeenCalled()
        expect(mockReset).not.toHaveBeenCalled()
        vi.useRealTimers()
    })

    it('switches to the test networks before a wallet exists, staying on the screen', () => {
        mockHasAccounts.mockReturnValue(false)
        const { result } = renderHook(() => useE2eFixtureDeeplink())

        result.current({ fixture: 'testnet' })

        expect(mockSetMode).toHaveBeenCalledWith('developer')
        expect(mockTraceSnapshot).toHaveBeenCalledWith('fixture:testnet')
        expect(mockReset).not.toHaveBeenCalled()
        expect(mockDismissAll).not.toHaveBeenCalled()
    })

    it('switches back to the live networks', () => {
        const { result } = renderHook(() => useE2eFixtureDeeplink())

        result.current({ fixture: 'mainnet' })

        expect(mockSetMode).toHaveBeenCalledWith('live')
        expect(mockTraceSnapshot).toHaveBeenCalledWith('fixture:mainnet')
        expect(mockReset).not.toHaveBeenCalled()
    })

    describe('history fixtures', () => {
        const flush = () => new Promise(resolve => setTimeout(resolve, 0))
        const homeReset = {
            index: 0,
            routes: [
                { name: 'TabBar', key: expect.stringMatching(/^TabBar-e2e-/) },
            ],
        }

        it('plants one worthless payment from the look-alike and the contact it imitates, then lands on Home', async () => {
            let finishSeeding: () => void = () => {}
            mockUpsertTransactions.mockImplementationOnce(
                () =>
                    new Promise<undefined>(resolve => {
                        finishSeeding = () => resolve(undefined)
                    }),
            )
            const { result } = renderHook(() => useE2eFixtureDeeplink())

            result.current({ fixture: 'history-look-alike' })
            await flush()

            expect(mockReplaceAllContacts).toHaveBeenCalledWith([
                expect.objectContaining({
                    addresses: { algorand: CONTACT_ADDRESS },
                }),
            ])
            expect(mockUpsertTransactions).toHaveBeenCalledTimes(1)
            const [{ items, accountAddress, scope }] = mockUpsertTransactions
                .mock.calls[0] as unknown as [
                {
                    items: {
                        id: string
                        sender: string
                        receiver: string
                        amount: { isZero: () => boolean }
                    }[]
                    accountAddress: string
                    scope: unknown
                },
            ]
            expect(items).toHaveLength(1)
            expect(items[0]).toMatchObject({
                id: LOOK_ALIKE_TRANSACTION_ID,
                sender: LOOK_ALIKE_ADDRESS,
                receiver: 'SELECTEDADDRESS',
            })
            expect(items[0].amount.isZero()).toBe(true)
            expect(accountAddress).toBe('SELECTEDADDRESS')
            expect(scope).toEqual(SELECTED_SCOPE)
            expect(mockReset).not.toHaveBeenCalled()

            finishSeeding()
            await flush()

            expect(mockInvalidate).toHaveBeenCalledWith(
                mockQueryClient,
                ['SELECTEDADDRESS'],
                SELECTED_SCOPE,
            )
            expect(mockReset).toHaveBeenCalledWith(homeReset)
        })

        it('drops the selected account history and lands on Home', async () => {
            const { result } = renderHook(() => useE2eFixtureDeeplink())

            result.current({ fixture: 'history-clear' })
            await flush()

            expect(mockDeleteTransactionsForAccount).toHaveBeenCalledWith({
                accountAddress: 'SELECTEDADDRESS',
            })
            expect(mockUpsertTransactions).not.toHaveBeenCalled()
            expect(mockInvalidate).toHaveBeenCalledWith(
                mockQueryClient,
                ['SELECTEDADDRESS'],
                SELECTED_SCOPE,
            )
            expect(mockReset).toHaveBeenCalledWith(homeReset)
        })

        it('still lands on Home when the seeding fails', async () => {
            mockUpsertTransactions.mockRejectedValueOnce(new Error('db'))
            const { result } = renderHook(() => useE2eFixtureDeeplink())

            result.current({ fixture: 'history-look-alike' })
            await flush()

            expect(mockReset).toHaveBeenCalledWith(homeReset)
        })

        it.each(['history-look-alike', 'history-clear'] as const)(
            'changes nothing for %s before a wallet exists',
            async fixture => {
                mockHasAccounts.mockReturnValue(false)
                const { result } = renderHook(() => useE2eFixtureDeeplink())

                result.current({ fixture })
                await flush()

                expect(mockUpsertTransactions).not.toHaveBeenCalled()
                expect(mockDeleteTransactionsForAccount).not.toHaveBeenCalled()
                expect(mockReplaceAllContacts).not.toHaveBeenCalled()
                expect(mockReset).not.toHaveBeenCalled()
            },
        )

        it.each(['history-look-alike', 'history-clear'] as const)(
            'changes nothing for %s when the account has no address on the network',
            async fixture => {
                mockAddressOn.mockReturnValue(undefined)
                const { result } = renderHook(() => useE2eFixtureDeeplink())

                result.current({ fixture })
                await flush()

                expect(mockUpsertTransactions).not.toHaveBeenCalled()
                expect(mockDeleteTransactionsForAccount).not.toHaveBeenCalled()
                expect(mockReset).not.toHaveBeenCalled()
            },
        )
    })

    describe('Pera 6 fixtures', () => {
        beforeEach(() => {
            mockHasAccounts.mockReturnValue(false)
            mockPlantPera6Data.mockResolvedValue('applied')
            mockResetPera6Data.mockResolvedValue(undefined)
        })

        it('plants the data before a wallet exists and traces it, staying on the screen', async () => {
            const { result } = renderHook(() => useE2eFixtureDeeplink())

            result.current({ fixture: 'pera6-import' })
            await vi.waitFor(() =>
                expect(mockTraceSnapshot).toHaveBeenCalledWith(
                    'fixture:pera6-import',
                ),
            )
            expect(mockPlantPera6Data).toHaveBeenCalledWith(
                mockSetConfigOverride,
                expect.any(Function),
            )
            mockPlantPera6Data.mock.calls[0][1]()
            expect(mockSetMigrationStatus).toHaveBeenCalledWith({
                needsMigration: false,
            })

            expect(mockReset).not.toHaveBeenCalled()
            expect(mockDismissAll).not.toHaveBeenCalled()
        })

        it('traces a build without migration dev tools as unavailable', async () => {
            mockPlantPera6Data.mockResolvedValue('unavailable')
            const { result } = renderHook(() => useE2eFixtureDeeplink())

            result.current({ fixture: 'pera6-import' })

            await vi.waitFor(() =>
                expect(mockTraceSnapshot).toHaveBeenCalledWith(
                    'fixture:pera6-import:unavailable',
                ),
            )
        })

        it('traces a failed plant and logs the error instead of throwing', async () => {
            mockPlantPera6Data.mockRejectedValue(new Error('denied'))
            const { result } = renderHook(() => useE2eFixtureDeeplink())

            result.current({ fixture: 'pera6-import' })

            await vi.waitFor(() =>
                expect(mockTraceSnapshot).toHaveBeenCalledWith(
                    'fixture:pera6-import:failed',
                ),
            )
            expect(mockLoggerError).toHaveBeenCalled()
        })

        it('traces a failed reset too', async () => {
            mockResetPera6Data.mockRejectedValue(new Error('denied'))
            const { result } = renderHook(() => useE2eFixtureDeeplink())

            result.current({ fixture: 'pera6-reset' })

            await vi.waitFor(() =>
                expect(mockTraceSnapshot).toHaveBeenCalledWith(
                    'fixture:pera6-reset:failed',
                ),
            )
        })

        it('removes the data with a wallet present too', async () => {
            mockHasAccounts.mockReturnValue(true)
            const { result } = renderHook(() => useE2eFixtureDeeplink())

            result.current({ fixture: 'pera6-reset' })

            await vi.waitFor(() =>
                expect(mockTraceSnapshot).toHaveBeenCalledWith(
                    'fixture:pera6-reset',
                ),
            )
            expect(mockResetPera6Data).toHaveBeenCalledTimes(1)
            expect(mockReset).not.toHaveBeenCalled()
        })
    })
})
