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

import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest'
import { renderHook } from '@testing-library/react'
import {
    toAlgorandNative,
    type PeraDisplayableTransaction,
} from '@perawallet/wallet-core-chain-algorand/blockchain'
import { useSigningPipeline } from '@perawallet/wallet-core-signing'
import { useTransactionWarnings } from '../useTransactionWarnings'

const SENDER = 'SENDER_ADDR'
const TARGET = 'TARGET_ADDR'

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useAllAccounts: () => [{ chains: { algorand: { address: SENDER } } }],
    useSigningAccounts: () => [{ chains: { algorand: { address: SENDER } } }],
    chainAccountOf: (
        account: { chains: Record<string, unknown> },
        chainId: string,
    ) => account.chains[chainId],
}))

vi.mock('@perawallet/wallet-core-signing', async importOriginal => ({
    ...(await importOriginal<object>()),
    useSigningPipeline: vi.fn(),
}))

const mockPipeline = (
    transactions: PeraDisplayableTransaction[],
    authorizerByIndex = new Map<number, string>(),
): void => {
    ;(useSigningPipeline as Mock).mockReturnValue({
        allTransactions: transactions.map(toAlgorandNative),
        authorizerByIndex,
    })
}

// Only the close fields matter here; the rest of the displayable shape is
// irrelevant to the aggregator under test.
const makeTx = (overrides: object) =>
    ({ sender: SENDER, ...overrides }) as unknown as PeraDisplayableTransaction

describe('useTransactionWarnings', () => {
    beforeEach(() => {
        mockPipeline([])
    })

    it('warns about a transaction from an unheld sender only when the request names a held signer for it', () => {
        const makeForeignClose = () =>
            makeTx({
                sender: 'FOREIGN_ADDR',
                paymentTransaction: { closeRemainderTo: TARGET },
                rawTransaction: {},
            })
        const unnamedTx = makeForeignClose()
        const namedTx = makeForeignClose()
        mockPipeline([unnamedTx, namedTx], new Map([[1, SENDER]]))

        const named = renderHook(() => useTransactionWarnings({ ...namedTx }))
        const unnamed = renderHook(() => useTransactionWarnings(unnamedTx))

        expect(named.result.current.warningsByType['close-account']).toEqual([
            {
                type: 'close-account',
                senderAddress: 'FOREIGN_ADDR',
                targetAddress: TARGET,
            },
        ])
        expect(unnamed.result.current.warningCount).toBe(0)
    })

    it('buckets a payment close-remainder as close-account', () => {
        const { result } = renderHook(() =>
            useTransactionWarnings(
                makeTx({
                    paymentTransaction: { closeRemainderTo: TARGET },
                }),
            ),
        )

        expect(result.current.warningCount).toBe(1)
        expect(result.current.warningsByType['close-account']).toEqual([
            {
                type: 'close-account',
                senderAddress: SENDER,
                targetAddress: TARGET,
            },
        ])
        expect(result.current.warningsByType['close-asset']).toEqual([])
    })

    // an ASA opt-out is a much smaller action than emptying an
    // account, so it must land in its own bucket and get its own copy.
    it('buckets an asset-transfer close-to as close-asset', () => {
        const { result } = renderHook(() =>
            useTransactionWarnings(
                makeTx({
                    assetTransferTransaction: { assetId: 7n, closeTo: TARGET },
                }),
            ),
        )

        expect(result.current.warningsByType['close-asset']).toEqual([
            {
                type: 'close-asset',
                senderAddress: SENDER,
                targetAddress: TARGET,
                assetId: '7',
            },
        ])
        expect(result.current.warningsByType['close-account']).toEqual([])
    })

    it.each([
        ['clear', 'app-clear'],
        ['update', 'app-update'],
        ['delete', 'app-delete'],
    ] as const)('buckets a %s app call as %s', (onCompletion, type) => {
        const { result } = renderHook(() =>
            useTransactionWarnings(
                makeTx({
                    applicationTransaction: {
                        applicationId: 1234n,
                        onCompletion,
                    },
                }),
            ),
        )

        expect(result.current.warningsByType[type]).toEqual([
            { type, senderAddress: SENDER, targetId: '1234' },
        ])
    })

    it.each([
        ['asset-roles', { manager: TARGET }, { roles: { manager: TARGET } }],
        ['asset-destroy', undefined, {}],
    ] as const)(
        'buckets an asset configuration as %s',
        (type, params, extra) => {
            const { result } = renderHook(() =>
                useTransactionWarnings(
                    makeTx({ assetConfigTransaction: { assetId: 7n, params } }),
                ),
            )

            expect(result.current.warningsByType[type]).toEqual([
                { type, senderAddress: SENDER, targetId: '7', ...extra },
            ])
        },
    )

    it('buckets a non-participation key registration', () => {
        const { result } = renderHook(() =>
            useTransactionWarnings(
                makeTx({ keyregTransaction: { nonParticipation: true } }),
            ),
        )

        expect(result.current.warningsByType['non-participation']).toHaveLength(
            1,
        )
    })

    it('reports no warnings for a plain payment', () => {
        const { result } = renderHook(() =>
            useTransactionWarnings(
                makeTx({ paymentTransaction: { amount: 1n } }),
            ),
        )

        expect(result.current.warningCount).toBe(0)
    })
})
