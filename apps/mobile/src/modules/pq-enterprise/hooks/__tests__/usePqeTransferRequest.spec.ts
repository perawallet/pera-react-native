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
import { act, renderHook } from '@testing-library/react'
import { Decimal } from 'decimal.js'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { PeraAsset } from '@perawallet/wallet-core-assets'
import { usePqeTransferRequest } from '../usePqeTransferRequest'

const mocks = vi.hoisted(() => ({
    mutateAsync: vi.fn(),
    requirePinVerification: vi.fn(),
    navigate: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-pq-enterprise', () => ({
    pqeNetworkOf: (scope: { chainId: string; networkId: string }) =>
        `${scope.chainId}-${scope.networkId}`,
    pqeAssetOf: (network: string, assetId: string, isNative: boolean) =>
        isNative ? `${network}:native` : `${network}:asa:${assetId}`,
    useRequestPqeTransferMutation: () => ({ mutateAsync: mocks.mutateAsync }),
}))
vi.mock('@modules/security', () => ({
    useRequirePinVerification: () => ({
        requirePinVerification: mocks.requirePinVerification,
    }),
}))
vi.mock('@react-navigation/native', async importOriginal => ({
    ...(await importOriginal<object>()),
    useNavigation: () => ({ navigate: mocks.navigate }),
}))

const account = {
    id: 'acc_1',
    name: 'Treasury',
    custody: { kind: 'pqEnterprise', walletId: 'wal_1' },
    chains: { algorand: { address: 'ADDR' } },
} as unknown as WalletAccount
const scope = { chainId: 'algorand', networkId: 'testnet' } as const
const algo = { assetId: '0', decimals: 6 } as PeraAsset
const usdc = { assetId: '10458941', decimals: 6 } as PeraAsset

describe('usePqeTransferRequest', () => {
    beforeEach(() => {
        mocks.mutateAsync.mockReset().mockResolvedValue({})
        mocks.requirePinVerification.mockReset().mockResolvedValue(true)
        mocks.navigate.mockClear()
    })

    it('requests the transfer from the wallet in base units of the network coin', async () => {
        const { result } = renderHook(() => usePqeTransferRequest())

        await act(async () => {
            await result.current.requestTransfer({
                account,
                scope,
                asset: algo,
                amount: new Decimal('1.5'),
                destination: 'DEST',
            })
        })

        const [request] = mocks.mutateAsync.mock.calls[0]
        expect(request).toMatchObject({
            walletId: 'wal_1',
            destination: 'DEST',
            asset: 'algorand-testnet:native',
        })
        expect(request.amount.toFixed()).toBe('1500000')
    })

    it('names an ASA by its id on the network', async () => {
        const { result } = renderHook(() => usePqeTransferRequest())

        await act(async () => {
            await result.current.requestTransfer({
                account,
                scope,
                asset: usdc,
                amount: new Decimal('2'),
                destination: 'DEST',
            })
        })

        expect(mocks.mutateAsync.mock.calls[0][0].asset).toBe(
            'algorand-testnet:asa:10458941',
        )
    })

    it('requests nothing when the PIN is cancelled', async () => {
        mocks.requirePinVerification.mockResolvedValue(false)
        const { result } = renderHook(() => usePqeTransferRequest())

        let isRequested: boolean | undefined
        await act(async () => {
            isRequested = await result.current.requestTransfer({
                account,
                scope,
                asset: algo,
                amount: new Decimal('1'),
                destination: 'DEST',
            })
        })

        expect(isRequested).toBe(false)
        expect(mocks.mutateAsync).not.toHaveBeenCalled()
    })

    it("opens the account's approvals", () => {
        const { result } = renderHook(() => usePqeTransferRequest())

        act(() => result.current.openApprovals('acc_1'))

        expect(mocks.navigate).toHaveBeenCalledWith('PqEnterprise', {
            screen: 'PqEnterpriseApprovals',
            params: { accountId: 'acc_1' },
        })
    })
})
