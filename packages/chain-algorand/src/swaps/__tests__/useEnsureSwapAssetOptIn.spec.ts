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

const {
    optInMock,
    accountInformationMock,
    getSuggestedParamsMock,
    buildMock,
    addAssetOptInMock,
    newGroupMock,
    submitWithFeeDelegationMock,
    waitForConfirmationMock,
} = vi.hoisted(() => {
    const addAssetOptIn = vi.fn()
    const build = vi.fn()
    return {
        waitForConfirmationMock: vi.fn(),
        optInMock: vi.fn(),
        accountInformationMock: vi.fn(),
        getSuggestedParamsMock: vi.fn(),
        buildMock: build,
        addAssetOptInMock: addAssetOptIn,
        newGroupMock: vi.fn(() => ({ addAssetOptIn, build })),
        submitWithFeeDelegationMock: vi.fn(),
    }
})

vi.mock('@perawallet/wallet-core-transactions', () => ({
    useAssetOptInMutation: () => ({ optIn: optInMock }),
}))

vi.mock('@perawallet/wallet-core-chain-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-chain-shared')
    >()),
    useSelectedScope: () => ({ chainId: 'algorand', networkId: 'mainnet' }),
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
    useMinimumFeeConfig: () => ({ assetMbr: 100_000n }),
    waitForTransactionConfirmation: waitForConfirmationMock,
}))

vi.mock('../../fee-delegation', async () => ({
    ...(await vi.importActual<object>('../../fee-delegation')),
    useFeeDelegation: () => ({
        submitWithFeeDelegation: submitWithFeeDelegationMock,
    }),
}))

vi.mock('../../transactions/transfer-fees', () => ({
    resolveAlgorandSenderFee: (_sender: string, minFee: bigint) => minFee * 2n,
}))

vi.mock('../../signing/unsignedTransaction', () => ({
    toUnsignedAlgorandTransactions: (transactions: unknown[]) => transactions,
}))

import { SignRequestProposedError } from '@perawallet/wallet-core-signing'
import { useEnsureSwapAssetOptIn } from '../useEnsureSwapAssetOptIn'

const ADDRESS = 'TESTADDRESS'
const ASA = 31566704n
const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const

const ensure = (
    assetId = ASA.toString(),
    onSubmitted?: (txIds: string[]) => void,
) => {
    const { result } = renderHook(() => useEnsureSwapAssetOptIn())
    return result.current({
        address: ADDRESS,
        scope: SCOPE,
        assetId,
        onSubmitted,
    })
}

describe('useEnsureSwapAssetOptIn', () => {
    beforeEach(() => {
        getSuggestedParamsMock.mockResolvedValue({ minFee: 1000 })
        buildMock.mockResolvedValue({ transactions: [{ txn: 'opt-in' }] })
        optInMock.mockResolvedValue({ txIds: ['SELF_FUNDED'] })
        submitWithFeeDelegationMock.mockResolvedValue(['SPONSORED'])
        waitForConfirmationMock.mockResolvedValue(undefined)
    })

    test('has nothing to do for the native asset', async () => {
        await expect(ensure('0')).resolves.toBe(true)

        expect(accountInformationMock).not.toHaveBeenCalled()
    })

    test('has nothing to do when already opted in', async () => {
        accountInformationMock.mockResolvedValue({
            assets: [{ assetId: ASA }],
            amount: 0n,
            minBalance: 0n,
        })
        const onSubmitted = vi.fn()

        await expect(ensure(undefined, onSubmitted)).resolves.toBe(true)

        expect(optInMock).not.toHaveBeenCalled()
        expect(submitWithFeeDelegationMock).not.toHaveBeenCalled()
        expect(onSubmitted).not.toHaveBeenCalled()
        expect(waitForConfirmationMock).not.toHaveBeenCalled()
    })

    test('opts in itself with enough spare balance', async () => {
        accountInformationMock.mockResolvedValue({
            assets: [],
            amount: 1_000_000n,
            minBalance: 100_000n,
        })

        await expect(ensure()).resolves.toBe(true)

        expect(optInMock).toHaveBeenCalledWith({
            sender: ADDRESS,
            assetId: ASA.toString(),
            maxFee: 2000n,
        })
        expect(submitWithFeeDelegationMock).not.toHaveBeenCalled()
    })

    test("opts in with a sponsor when the balance covers the plain fee but not the sender's own", async () => {
        accountInformationMock.mockResolvedValue({
            assets: [],
            amount: 202_000n - 1n,
            minBalance: 100_000n,
        })

        await expect(ensure()).resolves.toBe(true)

        expect(optInMock).not.toHaveBeenCalled()
        expect(submitWithFeeDelegationMock).toHaveBeenCalled()
    })

    test('leaves the account not ready while co-signers still have to approve its opt-in', async () => {
        accountInformationMock.mockResolvedValue({
            assets: [],
            amount: 1_000_000n,
            minBalance: 100_000n,
        })
        optInMock.mockRejectedValue(new SignRequestProposedError())

        await expect(ensure()).resolves.toBe(false)

        expect(waitForConfirmationMock).not.toHaveBeenCalled()
    })

    test('opts in with a sponsor when the balance falls short', async () => {
        accountInformationMock.mockResolvedValue({
            assets: [],
            amount: 100_000n,
            minBalance: 100_000n,
        })

        await expect(ensure()).resolves.toBe(true)

        expect(optInMock).not.toHaveBeenCalled()
        expect(addAssetOptInMock).toHaveBeenCalledWith(
            expect.objectContaining({ sender: ADDRESS, assetId: ASA }),
        )
        expect(submitWithFeeDelegationMock).toHaveBeenCalledWith(
            expect.objectContaining({
                account: ADDRESS,
                includeAssetOptInMbr: true,
                optInAssetIds: [ASA],
            }),
        )
    })

    test.each([
        ['a self-funded', 1_000_000n, 'SELF_FUNDED'],
        ['a sponsored', 100_000n, 'SPONSORED'],
    ])(
        'resolves %s opt-in only once algod confirms it, naming what it sent',
        async (_kind, amount, txId) => {
            accountInformationMock.mockResolvedValue({
                assets: [],
                amount,
                minBalance: 100_000n,
            })
            let confirm = (): void => undefined
            waitForConfirmationMock.mockReturnValue(
                new Promise<void>(resolve => {
                    confirm = resolve
                }),
            )
            const onSubmitted = vi.fn()

            let isResolved = false
            const result = ensure(undefined, onSubmitted).then(ready => {
                isResolved = true
                return ready
            })
            await vi.waitFor(() =>
                expect(waitForConfirmationMock).toHaveBeenCalled(),
            )

            expect(onSubmitted).toHaveBeenCalledWith([txId])
            expect(waitForConfirmationMock).toHaveBeenCalledWith(
                expect.anything(),
                txId,
            )
            expect(isResolved).toBe(false)
            confirm()
            await expect(result).resolves.toBe(true)
        },
    )

    test('fails when the opt-in never confirms', async () => {
        accountInformationMock.mockResolvedValue({
            assets: [],
            amount: 1_000_000n,
            minBalance: 100_000n,
        })
        waitForConfirmationMock.mockRejectedValue(
            new Error('Transaction not confirmed after 10 rounds'),
        )

        await expect(ensure()).rejects.toThrow('not confirmed')
    })

    test('lets a failed sponsorship reach the caller', async () => {
        accountInformationMock.mockResolvedValue({
            assets: [],
            amount: 0n,
            minBalance: 100_000n,
        })
        submitWithFeeDelegationMock.mockRejectedValue(new Error('attestation'))

        await expect(ensure()).rejects.toThrow('attestation')
    })
})
