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

import { describe, expect, it, vi } from 'vitest'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { EnsureSwapReceivable } from '../../chain-adapter'
import { SwapDestinationNotReadyError } from '../../errors'
import type {
    SwapOrder,
    SwapOrderStep,
    SwapSignTransactionsStep,
} from '../../models'
import {
    readySwapOrderOptIns,
    type ReadySwapOrderOptInsParams,
} from '../optInSteps'

const PAYOUT_SCOPE: ChainScope = { chainId: 'algorand', networkId: 'mainnet' }
const SOURCE_SCOPE: ChainScope = { chainId: 'ethereum', networkId: 'mainnet' }

const optInStep = (
    overrides: Partial<SwapSignTransactionsStep> = {},
): SwapSignTransactionsStep => ({
    kind: 'sign-transactions',
    scope: PAYOUT_SCOPE,
    purpose: 'opt_in',
    transactions: ['unsigned-opt-in'],
    presignedTransactions: null,
    feeDelegation: {
        account: 'RECEIVER',
        includeAssetOptInMbr: true,
        optInAssetIds: ['31566704'],
    },
    ...overrides,
})

const swapStep: SwapOrderStep = {
    kind: 'sign-transactions',
    scope: SOURCE_SCOPE,
    purpose: 'swap',
    transactions: ['approve', 'swap'],
    presignedTransactions: null,
    feeDelegation: null,
}

const order = (steps: SwapOrderStep[]): SwapOrder => ({
    orderId: 'order-1',
    status: 'pending',
    expiresAt: null,
    steps,
})

const ready = (
    overrides: Partial<ReadySwapOrderOptInsParams> &
        Pick<ReadySwapOrderOptInsParams, 'order'>,
) =>
    readySwapOrderOptIns({
        quoted: {
            destinationAddress: 'RECEIVER',
            destinationAsset: { ...PAYOUT_SCOPE, assetId: '31566704' },
        },
        ensureReceivable: vi.fn<EnsureSwapReceivable>(async () => true),
        isCancelled: () => false,
        ...overrides,
    })

describe('readySwapOrderOptIns', () => {
    it("opts the step's account in to its asset and leaves only the next step to sign", async () => {
        const ensureReceivable = vi.fn<EnsureSwapReceivable>(
            async ({ onSubmitted }) => {
                onSubmitted?.(['OPTIN'])
                return true
            },
        )

        const readied = await ready({
            order: order([optInStep(), swapStep]),
            ensureReceivable,
        })

        expect(ensureReceivable).toHaveBeenCalledWith({
            address: 'RECEIVER',
            scope: PAYOUT_SCOPE,
            assetId: '31566704',
            onSubmitted: expect.any(Function),
        })
        expect(readied.order.steps).toEqual([swapStep])
        expect(readied.reported).toEqual([
            { scope: PAYOUT_SCOPE, txHash: 'OPTIN', purpose: 'opt_in' },
        ])
    })

    it('reports nothing for an account already opted in', async () => {
        const readied = await ready({ order: order([optInStep(), swapStep]) })

        expect(readied.order.steps).toEqual([swapStep])
        expect(readied.reported).toEqual([])
    })

    it('leaves an order without an opt-in step as it is', async () => {
        const ensureReceivable = vi.fn<EnsureSwapReceivable>()

        const readied = await ready({
            order: order([swapStep]),
            ensureReceivable,
        })

        expect(readied.order.steps).toEqual([swapStep])
        expect(ensureReceivable).not.toHaveBeenCalled()
    })

    it('stops with the opt-in failure before the next step', async () => {
        const failure = new Error('sponsor unavailable')

        const result = ready({
            order: order([optInStep(), swapStep]),
            ensureReceivable: async () => {
                throw failure
            },
        })

        await expect(result).rejects.toBeInstanceOf(
            SwapDestinationNotReadyError,
        )
        await expect(result).rejects.toMatchObject({
            reason: failure,
            isDeclined: false,
        })
    })

    it('stops as declined when the user declines the opt-in', async () => {
        await expect(
            ready({
                order: order([optInStep(), swapStep]),
                ensureReceivable: async () => false,
            }),
        ).rejects.toMatchObject({ isDeclined: true })
    })

    it.each<[string, Partial<ReadySwapOrderOptInsParams>, SwapOrderStep]>([
        [
            'nothing can ready the account',
            { ensureReceivable: undefined },
            optInStep(),
        ],
        [
            'the step names no sponsorship',
            {},
            optInStep({ feeDelegation: null }),
        ],
        [
            'the step names no asset',
            {},
            optInStep({
                feeDelegation: {
                    account: 'RECEIVER',
                    includeAssetOptInMbr: true,
                    optInAssetIds: [],
                },
            }),
        ],
        [
            'the step is not on the payout chain',
            {},
            optInStep({ scope: SOURCE_SCOPE }),
        ],
        [
            'the step names an account other than the quoted one',
            {},
            optInStep({
                feeDelegation: {
                    account: 'OTHER',
                    includeAssetOptInMbr: true,
                    optInAssetIds: ['31566704'],
                },
            }),
        ],
        [
            'the step names an asset beside the quoted one',
            {},
            optInStep({
                feeDelegation: {
                    account: 'RECEIVER',
                    includeAssetOptInMbr: true,
                    optInAssetIds: ['31566704', '999'],
                },
            }),
        ],
        ['the swap was cancelled', { isCancelled: () => true }, optInStep()],
    ])('never signs an opt-in step when %s', async (_case, overrides, step) => {
        const ensureReceivable = vi.fn<EnsureSwapReceivable>()

        const readied = await ready({
            order: order([step, swapStep]),
            ensureReceivable,
            ...overrides,
        })

        expect(readied.order.steps).toEqual([
            { kind: 'unsupported', routerKind: 'sign_transactions' },
            swapStep,
        ])
        expect(ensureReceivable).not.toHaveBeenCalled()
    })
})
