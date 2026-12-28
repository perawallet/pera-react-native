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

import React from 'react'
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@test-utils/render'
import {
    useAllAccounts,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { AlgorandTransactionView } from '@perawallet/wallet-core-chain-algorand/blockchain'
import type {
    ChainScope,
    TransactionNative,
} from '@perawallet/wallet-core-chain-contract'
import {
    buildAlgorandAssetTransferFixture,
    buildAlgorandDisplayFixture,
    FIXTURE_RECEIVER,
    FIXTURE_SENDER,
    FIXTURE_TRANSACTION_ID,
    type AlgorandDisplayFixtureKind,
} from '@test-utils/algorand-display-fixtures'
import { TransactionDetailBody } from '../TransactionDetailBody'

const SCOPE: ChainScope = { chainId: 'algorand', networkId: 'mainnet' }

// The global mock stubs the blockchain barrel; the bodies classify with the real utils.
// The suffix has its own spec; here the hero's title is the row label it wraps.
vi.mock('@modules/signing/hooks/useTransactionHeroTitle', () => ({
    useTransactionHeroTitle:
        () =>
        ({ key }: { key: string }) =>
            key,
}))

vi.mock('@perawallet/wallet-core-chain-algorand/blockchain', async () => ({
    ...(await vi.importActual<
        typeof import('@packages/chain-algorand/src/blockchain/utils/warnings')
    >('@packages/chain-algorand/src/blockchain/utils/warnings')),
    ...(await vi.importActual<
        typeof import('@packages/chain-algorand/src/blockchain/utils/transactions')
    >('@packages/chain-algorand/src/blockchain/utils/transactions')),
    ...(await vi.importActual<
        typeof import('@packages/chain-algorand/src/blockchain/models/transaction-view')
    >('@packages/chain-algorand/src/blockchain/models/transaction-view')),
    ...(await vi.importActual<
        typeof import('@packages/chain-algorand/src/blockchain/utils/json')
    >('@packages/chain-algorand/src/blockchain/utils/json')),
    ...(await vi.importActual<
        typeof import('@packages/chain-algorand/src/blockchain/utils/addresses')
    >('@packages/chain-algorand/src/blockchain/utils/addresses')),
    // The Algorand signing adapter binds this member at module load.
    useFetchSuggestedMinFee: vi.fn(() => async () => 1000n),
}))

vi.mock('@perawallet/wallet-core-names', () => ({
    useNameForAddressQuery: () => ({ data: [], isPending: false }),
}))

const mockNetworkConfig = { explorerUrl: 'https://explorer.test' }
vi.mock('@perawallet/wallet-core-config', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@perawallet/wallet-core-config')>()
    return {
        ...actual,
        getChainConfig: (
            scope: Parameters<typeof actual.getChainConfig>[0],
        ) => ({
            ...actual.getChainConfig(scope),
            explorerUrl: mockNetworkConfig.explorerUrl,
        }),
    }
})

const renderDetail = (
    transaction: TransactionNative,
    onRelatedTransactionPress?: (related: TransactionNative) => void,
) =>
    render(
        <TransactionDetailBody
            scope={SCOPE}
            transaction={transaction}
            onRelatedTransactionPress={onRelatedTransactionPress}
        />,
    )

type DetailExpectation = {
    title: string
    participants: [label: string, address: string][]
}

const DETAIL_KINDS: [AlgorandDisplayFixtureKind, DetailExpectation][] = [
    [
        'payment',
        {
            title: 'transactions.list_item.receive',
            participants: [
                ['transactions.common.from', FIXTURE_SENDER],
                ['transactions.common.to', FIXTURE_RECEIVER],
            ],
        },
    ],
    [
        'asset-transfer',
        {
            title: 'transactions.list_item.receive',
            participants: [
                ['transactions.common.from', FIXTURE_SENDER],
                ['transactions.common.to', FIXTURE_RECEIVER],
            ],
        },
    ],
    [
        'asset-config',
        {
            title: 'transactions.list_item.asset_config',
            participants: [
                ['transactions.asset_config.manager', FIXTURE_SENDER],
            ],
        },
    ],
    [
        'asset-freeze',
        {
            title: 'transactions.list_item.asset_freeze',
            participants: [
                ['transactions.asset_freeze.target', FIXTURE_RECEIVER],
            ],
        },
    ],
    [
        'key-registration',
        {
            title: 'transactions.list_item.key_registration',
            participants: [['transactions.common.from', FIXTURE_SENDER]],
        },
    ],
    [
        'app-call',
        { title: 'transactions.list_item.app_call', participants: [] },
    ],
    [
        'heartbeat',
        {
            title: 'transactions.list_item.heartbeat',
            participants: [
                ['transactions.heartbeat.account', FIXTURE_RECEIVER],
                ['transactions.common.from', FIXTURE_SENDER],
            ],
        },
    ],
]

// lanekeep-ignore-next-line pera/no-module-component-specs reason: asserts what the user sees before signing, the security boundary of the review
describe('TransactionDetailBody', () => {
    beforeEach(() => {
        mockNetworkConfig.explorerUrl = 'https://explorer.test'
    })

    describe.each(DETAIL_KINDS)('%s', (kind, expected) => {
        beforeEach(() => {
            renderDetail(buildAlgorandDisplayFixture(kind))
        })

        it('renders the header titled as history names it, with completed status', () => {
            expect(screen.getByText(expected.title)).toBeTruthy()
            expect(
                screen.getByText('transactions.common.completed'),
            ).toBeTruthy()
        })

        it('renders the transaction identifier and the explorer link', () => {
            expect(screen.getByText(FIXTURE_TRANSACTION_ID)).toBeTruthy()
            expect(
                screen.getByTestId('transaction_detail_explorer'),
            ).toBeTruthy()
        })

        it('renders the fee', () => {
            const feeRow = screen.getByTestId('transaction_detail_fee')
            expect(
                within(feeRow).getByText('transactions.common.fee'),
            ).toBeTruthy()
            expect(within(feeRow).getByText(/0\.001/)).toBeTruthy()
        })

        if (expected.participants.length > 0) {
            it('renders the participants', () => {
                for (const [label, address] of expected.participants) {
                    expect(screen.getByText(label)).toBeTruthy()
                    expect(screen.getAllByText(address).length).toBeGreaterThan(
                        0,
                    )
                }
            })
        }
    })

    it.each([
        [
            'opt-out',
            'transactions.list_item.opt_out',
            'transactions.common.close_to',
            FIXTURE_RECEIVER,
        ],
        [
            'clawback',
            'transactions.list_item.receive',
            'transactions.asset_transfer.clawback_from',
            FIXTURE_RECEIVER,
        ],
    ] as const)(
        'renders the asset %s row alongside the fee',
        (variant, title, label, address) => {
            renderDetail(buildAlgorandAssetTransferFixture(variant))

            expect(screen.getByText(title)).toBeTruthy()
            expect(screen.getByText(label)).toBeTruthy()
            expect(screen.getAllByText(address).length).toBeGreaterThan(0)
            expect(screen.getByTestId('transaction_detail_fee')).toBeTruthy()
        },
    )

    it.each([
        ['state-proof', 'transactions.type.stpf'],
        ['unknown', 'transactions.unknown.title'],
    ] as const)(
        'renders the %s placeholder instead of a body',
        (kind, title) => {
            renderDetail(buildAlgorandDisplayFixture(kind))

            expect(screen.getByText(title)).toBeTruthy()
            expect(screen.queryByTestId('transaction_detail_fee')).toBeNull()
        },
    )

    it('renders nothing for a family with no registered body', () => {
        const { container } = renderDetail({
            family: 'evm',
            transaction: {},
        })

        expect(container.textContent).toBe('')
    })

    it('re-tags a pressed inner transaction with its family', () => {
        const onRelatedTransactionPress = vi.fn()
        const transaction = buildAlgorandDisplayFixture('app-call')
        renderDetail(transaction, onRelatedTransactionPress)

        fireEvent.click(screen.getByText('transactions.type.pay'))

        expect(onRelatedTransactionPress).toHaveBeenCalledWith({
            family: 'algorand',
            transaction: (transaction.transaction as AlgorandTransactionView)
                .innerTxns?.[0],
        })
    })

    it('shows no status, identifier or explorer link for an unsigned transaction', () => {
        renderDetail(
            buildAlgorandDisplayFixture('payment', {
                id: '',
                confirmedRound: undefined,
            }),
        )

        expect(screen.queryByText('transactions.common.pending')).toBeNull()
        expect(screen.queryByText(FIXTURE_TRANSACTION_ID)).toBeNull()
        expect(screen.queryByTestId('transaction_detail_explorer')).toBeNull()
        expect(screen.getByTestId('transaction_detail_fee')).toBeTruthy()
    })

    describe('warnings', () => {
        const clearState: Partial<AlgorandTransactionView> = {
            applicationTransaction: {
                applicationId: 1234n,
                onCompletion: 'clear',
            },
        }

        beforeEach(() => {
            vi.mocked(useAllAccounts).mockReturnValue([
                { chains: { algorand: { address: FIXTURE_SENDER } } },
            ] as unknown as WalletAccount[])
        })

        afterEach(() => {
            vi.mocked(useAllAccounts).mockReturnValue([])
        })

        it('warns about a clear-state call that is not signed yet', () => {
            renderDetail(
                buildAlgorandDisplayFixture('app-call', {
                    ...clearState,
                    id: undefined,
                    confirmedRound: undefined,
                }),
            )

            expect(screen.getByText('transactions.warning.title')).toBeTruthy()
        })

        it.each([
            ['with an id', {}],
            ['with a round but no id', { id: undefined }],
            ['with an id but no round yet', { confirmedRound: undefined }],
        ])('shows no warning on a sent clear-state call %s', (_, state) => {
            renderDetail(
                buildAlgorandDisplayFixture('app-call', {
                    ...clearState,
                    ...state,
                }),
            )

            expect(screen.queryByText('transactions.warning.title')).toBeNull()
        })
    })

    it('hides the explorer link on a network without an explorer', () => {
        mockNetworkConfig.explorerUrl = ''
        renderDetail(buildAlgorandDisplayFixture('payment'))

        expect(screen.queryByTestId('transaction_detail_explorer')).toBeNull()
        expect(screen.getByText(FIXTURE_TRANSACTION_ID)).toBeTruthy()
    })
})
