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

// @vitest-environment jsdom
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React from 'react'

const {
    optInMock,
    accountInformationMock,
    getSuggestedParamsMock,
    buildMock,
    newGroupMock,
    submitWithFeeDelegationMock,
    useMinimumFeeConfigMock,
    waitForConfirmationMock,
} = vi.hoisted(() => {
    const addAssetOptIn = vi.fn()
    const build = vi.fn()
    return {
        optInMock: vi.fn(),
        accountInformationMock: vi.fn(),
        getSuggestedParamsMock: vi.fn(),
        buildMock: build,
        newGroupMock: vi.fn(() => ({ addAssetOptIn, build })),
        submitWithFeeDelegationMock: vi.fn(),
        useMinimumFeeConfigMock: vi.fn(),
        waitForConfirmationMock: vi.fn(),
    }
})

vi.mock('@perawallet/wallet-core-transactions', () => ({
    useAssetOptInMutation: () => ({
        optIn: optInMock,
        isLoading: false,
        isError: false,
        error: null,
    }),
}))

vi.mock('../../blockchain', async () => ({
    ...(await vi.importActual<object>('../../blockchain')),
    useAlgorandClient: () => ({
        client: {
            algod: {
                accountInformation: () => ({ do: accountInformationMock }),
            },
        },
        getSuggestedParams: getSuggestedParamsMock,
        newGroup: newGroupMock,
    }),
    useMinimumFeeConfig: () => useMinimumFeeConfigMock(),
    waitForTransactionConfirmation: waitForConfirmationMock,
}))

vi.mock('../../transactions/transfer-fees', () => ({
    resolveAlgorandSenderFee: (_sender: string, minFee: bigint) => minFee,
}))

vi.mock('../../fee-delegation', async () => ({
    ...(await vi.importActual<object>('../../fee-delegation')),
    useFeeDelegation: () => ({
        submitWithFeeDelegation: submitWithFeeDelegationMock,
    }),
}))

import {
    FeeDelegationAttestationRequiredError,
    FeeDelegationSharedAccountError,
    FeeDelegationUnavailableError,
} from '../../fee-delegation'
import {
    RampAttestationRequiredError,
    RampSharedAccountUnfundedError,
    RampSponsorUnavailableError,
} from '@perawallet/wallet-core-onramp'
import { useEnsureDestinationOptIn } from '../useEnsureDestinationOptIn'

const ADDRESS = 'TESTADDRESS'
const ASSET_ID = 31566704n
const MAINNET = { chainId: 'algorand', networkId: 'mainnet' } as const
const ALGO_ASSET_ID = '0'
const USDC_ASSET_ID = ASSET_ID.toString()

function createWrapper() {
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    })
    return ({ children }: { children: React.ReactNode }) =>
        React.createElement(
            QueryClientProvider,
            { client: queryClient },
            children,
        )
}

function renderEnsure() {
    return renderHook(() => useEnsureDestinationOptIn(), {
        wrapper: createWrapper(),
    }).result
}

beforeEach(() => {
    vi.clearAllMocks()
    getSuggestedParamsMock.mockResolvedValue({ minFee: 1000n })
    waitForConfirmationMock.mockResolvedValue(undefined)
    buildMock.mockResolvedValue({
        transactions: [{ txn: { id: 'optin', sender: 'TESTADDRESS' } }],
    })
    useMinimumFeeConfigMock.mockReturnValue({
        minTxnFee: 1000n,
        pqMultiplier: 3n,
        assetMbr: 100_000n,
        baseAccountMbr: 100_000n,
    })
})

describe('onramp/useEnsureDestinationOptIn', () => {
    test('ALGO destination resolves without opt-in or delegation', async () => {
        const result = renderEnsure()

        await expect(
            result.current.ensureOptIn({
                address: ADDRESS,
                scope: MAINNET,
                assetId: ALGO_ASSET_ID,
            }),
        ).resolves.toBe(true)

        expect(accountInformationMock).not.toHaveBeenCalled()
        expect(optInMock).not.toHaveBeenCalled()
        expect(submitWithFeeDelegationMock).not.toHaveBeenCalled()
    })

    test('already opted in resolves without opt-in', async () => {
        accountInformationMock.mockResolvedValue({
            amount: 10_000_000n,
            minBalance: 100_000n,
            assets: [{ assetId: ASSET_ID }],
        })

        const result = renderEnsure()

        await expect(
            result.current.ensureOptIn({
                address: ADDRESS,
                scope: MAINNET,
                assetId: USDC_ASSET_ID,
            }),
        ).resolves.toBe(true)

        expect(optInMock).not.toHaveBeenCalled()
        expect(submitWithFeeDelegationMock).not.toHaveBeenCalled()
    })

    test('not opted in + sufficient ALGO does a self-funded opt-in', async () => {
        accountInformationMock.mockResolvedValue({
            amount: 10_000_000n,
            minBalance: 100_000n,
            assets: [],
        })
        optInMock.mockResolvedValue({ txIds: ['tx1'] })

        const result = renderEnsure()

        await result.current.ensureOptIn({
            address: ADDRESS,
            scope: MAINNET,
            assetId: USDC_ASSET_ID,
        })

        expect(optInMock).toHaveBeenCalledWith({
            sender: ADDRESS,
            assetId: USDC_ASSET_ID,
            maxFee: 1000n,
        })
        expect(submitWithFeeDelegationMock).not.toHaveBeenCalled()
    })

    test('not opted in + insufficient ALGO delegates the opt-in with MBR funding', async () => {
        accountInformationMock.mockResolvedValue({
            amount: 100_000n,
            minBalance: 100_000n,
            assets: [],
        })
        submitWithFeeDelegationMock.mockResolvedValue(['tx1'])

        const result = renderEnsure()

        await result.current.ensureOptIn({
            address: ADDRESS,
            scope: MAINNET,
            assetId: USDC_ASSET_ID,
        })

        expect(optInMock).not.toHaveBeenCalled()
        expect(submitWithFeeDelegationMock).toHaveBeenCalledTimes(1)
        expect(submitWithFeeDelegationMock).toHaveBeenCalledWith({
            account: ADDRESS,
            transactions: [
                expect.objectContaining({
                    payload: {
                        transaction: { id: 'optin', sender: 'TESTADDRESS' },
                    },
                    scope: expect.objectContaining({ chainId: 'algorand' }),
                }),
            ],
            includeAssetOptInMbr: true,
            optInAssetIds: [ASSET_ID],
            sourceMetadata: expect.objectContaining({
                name: 'onramp-opt-in',
            }),
        })
    })

    test('sponsorship threshold follows the remote-config asset MBR', async () => {
        // Non-default asset MBR (200000). Balance 250000 clears the old
        // threshold (100000 + 100000 + 1000 = 201000 → self-funded) but not
        // the new one (100000 + 200000 + 1000 = 301000 → sponsored/delegated).
        useMinimumFeeConfigMock.mockReturnValue({
            minTxnFee: 1000n,
            pqMultiplier: 3n,
            assetMbr: 200_000n,
            baseAccountMbr: 100_000n,
        })
        accountInformationMock.mockResolvedValue({
            amount: 250_000n,
            minBalance: 100_000n,
            assets: [],
        })
        submitWithFeeDelegationMock.mockResolvedValue(['tx1'])

        const result = renderEnsure()

        await result.current.ensureOptIn({
            address: ADDRESS,
            scope: MAINNET,
            assetId: USDC_ASSET_ID,
        })

        expect(optInMock).not.toHaveBeenCalled()
        expect(submitWithFeeDelegationMock).toHaveBeenCalledTimes(1)
    })

    test('asks for confirmation with isSponsored=false when self-funding', async () => {
        accountInformationMock.mockResolvedValue({
            amount: 10_000_000n,
            minBalance: 100_000n,
            assets: [],
        })
        optInMock.mockResolvedValue({ txIds: ['tx1'] })
        const confirm = vi.fn().mockResolvedValue(true)

        const result = renderEnsure()

        await expect(
            result.current.ensureOptIn({
                address: ADDRESS,
                scope: MAINNET,
                assetId: USDC_ASSET_ID,
                confirm,
            }),
        ).resolves.toBe(true)

        expect(confirm).toHaveBeenCalledWith({
            assetId: ASSET_ID.toString(),
            isSponsored: false,
        })
        expect(optInMock).toHaveBeenCalledTimes(1)
    })

    test('asks for confirmation with isSponsored=true when delegating', async () => {
        accountInformationMock.mockResolvedValue({
            amount: 100_000n,
            minBalance: 100_000n,
            assets: [],
        })
        submitWithFeeDelegationMock.mockResolvedValue(['tx1'])
        const confirm = vi.fn().mockResolvedValue(true)

        const result = renderEnsure()

        await expect(
            result.current.ensureOptIn({
                address: ADDRESS,
                scope: MAINNET,
                assetId: USDC_ASSET_ID,
                confirm,
            }),
        ).resolves.toBe(true)

        expect(confirm).toHaveBeenCalledWith({
            assetId: ASSET_ID.toString(),
            isSponsored: true,
        })
        expect(submitWithFeeDelegationMock).toHaveBeenCalledTimes(1)
    })

    test('declining the confirmation resolves false and performs nothing', async () => {
        accountInformationMock.mockResolvedValue({
            amount: 100_000n,
            minBalance: 100_000n,
            assets: [],
        })
        const confirm = vi.fn().mockResolvedValue(false)

        const result = renderEnsure()

        await expect(
            result.current.ensureOptIn({
                address: ADDRESS,
                scope: MAINNET,
                assetId: USDC_ASSET_ID,
                confirm,
            }),
        ).resolves.toBe(false)

        expect(optInMock).not.toHaveBeenCalled()
        expect(submitWithFeeDelegationMock).not.toHaveBeenCalled()
    })

    test('fee-delegation failures propagate to the caller', async () => {
        accountInformationMock.mockResolvedValue({
            amount: 100_000n,
            minBalance: 100_000n,
            assets: [],
        })
        const failure = new Error('attestation missing')
        submitWithFeeDelegationMock.mockRejectedValue(failure)

        const result = renderEnsure()

        await expect(
            result.current.ensureOptIn({
                address: ADDRESS,
                scope: MAINNET,
                assetId: USDC_ASSET_ID,
            }),
        ).rejects.toBe(failure)
    })

    test('a missing device attestation surfaces as the onramp error', async () => {
        accountInformationMock.mockResolvedValue({
            amount: 100_000n,
            minBalance: 100_000n,
            assets: [],
        })
        submitWithFeeDelegationMock.mockRejectedValue(
            new FeeDelegationAttestationRequiredError(),
        )

        const result = renderEnsure()

        await expect(
            result.current.ensureOptIn({
                address: ADDRESS,
                scope: MAINNET,
                assetId: USDC_ASSET_ID,
            }),
        ).rejects.toBeInstanceOf(RampAttestationRequiredError)
    })

    test('a sponsor that cannot pay surfaces as the onramp error', async () => {
        accountInformationMock.mockResolvedValue({
            amount: 100_000n,
            minBalance: 100_000n,
            assets: [],
        })
        submitWithFeeDelegationMock.mockRejectedValue(
            new FeeDelegationUnavailableError(),
        )

        const result = renderEnsure()

        await expect(
            result.current.ensureOptIn({
                address: ADDRESS,
                scope: MAINNET,
                assetId: USDC_ASSET_ID,
            }),
        ).rejects.toBeInstanceOf(RampSponsorUnavailableError)
    })

    test('a shared account that needs a sponsor surfaces as the onramp error', async () => {
        accountInformationMock.mockResolvedValue({
            amount: 100_000n,
            minBalance: 100_000n,
            assets: [],
        })
        submitWithFeeDelegationMock.mockRejectedValue(
            new FeeDelegationSharedAccountError(),
        )

        const result = renderEnsure()

        await expect(
            result.current.ensureOptIn({
                address: ADDRESS,
                scope: MAINNET,
                assetId: USDC_ASSET_ID,
            }),
        ).rejects.toBeInstanceOf(RampSharedAccountUnfundedError)
    })
})
