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
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { MultisigSignRequest } from '@perawallet/wallet-core-multisig'
import type { SignRequest } from '@perawallet/wallet-core-signing'

const mocks = vi.hoisted(() => ({
    accounts: [] as WalletAccount[],
    pending: [] as SignRequest[],
    addSignRequest: vi.fn(),
    errorToast: vi.fn(),
    localUnsignedSigners: vi.fn<() => WalletAccount[]>(() => []),
    inFlightAddresses: vi.fn<() => Set<string>>(() => new Set()),
    buildCosign: vi.fn(),
}))

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({ errorToast: mocks.errorToast }),
}))

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-accounts')
    >()),
    useAllAccounts: () => mocks.accounts,
}))

vi.mock('@perawallet/wallet-core-chain-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-chain-shared')
    >()),
    // The accounts barrel subscribes to the network store at load.
    useNetworkStore: {
        getState: () => ({ network: 'mainnet' }),
        subscribe: () => () => {},
    },
}))

vi.mock('@perawallet/wallet-core-signing', () => ({
    useSigningRequest: () => ({
        addSignRequest: mocks.addSignRequest,
        pendingSignRequests: mocks.pending,
    }),
}))

vi.mock('../../utils/getLocalUnsignedSigners', () => ({
    getLocalUnsignedSigners: () => mocks.localUnsignedSigners(),
}))

vi.mock('../../utils/getInFlightCosignAddresses', () => ({
    getInFlightCosignAddresses: (...args: unknown[]) =>
        mocks.inFlightAddresses(...(args as [])),
}))

vi.mock('../../utils/buildMultisigCosignRequest', () => ({
    buildMultisigCosignRequest: (args: {
        signRequest: MultisigSignRequest
        signerAddress: string
    }) => {
        mocks.buildCosign(args)
        return { id: `${args.signRequest.id}:${args.signerAddress}` }
    },
}))

import { useMultisigCosignDispatch } from '../useMultisigCosignDispatch'

const local = (address: string): WalletAccount => ({
    id: `local-${address}`,
    name: address,
    custody: { kind: 'local', seed: null },
    chains: { algorand: { address, keyPairId: `kp-${address}` } },
})

const ledger = (address: string): WalletAccount => ({
    id: `ledger-${address}`,
    name: address,
    custody: {
        kind: 'hardware',
        device: {
            manufacturer: 'ledger',
            deviceId: 'dev-1',
            deviceName: 'Ledger Nano X',
            transportType: 'ble',
        },
        accountIndex: 0,
    },
    chains: { algorand: { address } },
})

const signRequest = (
    overrides: Partial<MultisigSignRequest> = {},
): MultisigSignRequest =>
    ({
        id: 'sr-1',
        status: 'pending',
        multisigAccount: {
            address: 'MULTISIG',
            version: 1,
            threshold: 2,
            participantAddresses: ['A', 'B', 'C'],
        },
        transactionLists: [{ rawTransactions: ['tx'], responses: [] }],
        ...overrides,
    }) as unknown as MultisigSignRequest

describe('useMultisigCosignDispatch', () => {
    beforeEach(() => {
        mocks.accounts = [local('A'), local('B')]
        mocks.pending = []
        mocks.addSignRequest.mockReset()
        mocks.errorToast.mockReset()
        mocks.buildCosign.mockReset()
        mocks.localUnsignedSigners.mockReset()
        mocks.localUnsignedSigners.mockReturnValue([])
        mocks.inFlightAddresses.mockReset()
        mocks.inFlightAddresses.mockReturnValue(new Set())
    })

    it('dispatches one cosign per needed local signer', () => {
        mocks.localUnsignedSigners.mockReturnValue([local('A'), local('B')])
        const { result } = renderHook(() => useMultisigCosignDispatch())

        const outcome = result.current(signRequest())

        expect(outcome).toEqual({
            kind: 'dispatched',
            requestIds: ['sr-1:A', 'sr-1:B'],
        })
        expect(mocks.addSignRequest).toHaveBeenCalledTimes(2)
    })

    it('needsSheet when a Ledger participant is unsigned', () => {
        mocks.localUnsignedSigners.mockReturnValue([local('A'), ledger('L')])
        const { result } = renderHook(() => useMultisigCosignDispatch())

        const outcome = result.current(signRequest())

        expect(outcome).toEqual({ kind: 'needsSheet', chainId: 'algorand' })
        expect(mocks.addSignRequest).not.toHaveBeenCalled()
    })

    it('needsSheet for a request that is no longer actionable', () => {
        mocks.localUnsignedSigners.mockReturnValue([local('A')])
        const { result } = renderHook(() => useMultisigCosignDispatch())

        const outcome = result.current(signRequest({ status: 'confirmed' }))

        expect(outcome).toEqual({ kind: 'needsSheet', chainId: 'algorand' })
        expect(mocks.addSignRequest).not.toHaveBeenCalled()
    })

    it('dispatches once for a signer holding every slot still needed', () => {
        mocks.localUnsignedSigners.mockReturnValue([local('A'), local('B')])
        const { result } = renderHook(() => useMultisigCosignDispatch())

        const outcome = result.current(
            signRequest({
                multisigAccount: {
                    address: 'MULTISIG',
                    version: 1,
                    threshold: 2,
                    participantAddresses: ['A', 'A', 'B'],
                } as unknown as MultisigSignRequest['multisigAccount'],
            }),
        )

        expect(outcome).toEqual({ kind: 'dispatched', requestIds: ['sr-1:A'] })
    })

    it('needsSheet when the threshold is already met', () => {
        mocks.localUnsignedSigners.mockReturnValue([local('B')])
        const { result } = renderHook(() => useMultisigCosignDispatch())

        const outcome = result.current(
            signRequest({
                transactionLists: [
                    {
                        rawTransactions: ['tx'],
                        responses: [
                            { address: 'A', response: 'signed' },
                            { address: 'C', response: 'signed' },
                        ],
                    },
                ] as unknown as MultisigSignRequest['transactionLists'],
            }),
        )

        expect(outcome).toEqual({ kind: 'needsSheet', chainId: 'algorand' })
        expect(mocks.addSignRequest).not.toHaveBeenCalled()
    })

    it('empty requestIds when already in flight', () => {
        mocks.localUnsignedSigners.mockReturnValue([local('A'), local('B')])
        mocks.inFlightAddresses.mockReturnValue(new Set(['A', 'B']))
        const { result } = renderHook(() => useMultisigCosignDispatch())

        const outcome = result.current(signRequest())

        expect(outcome).toEqual({ kind: 'dispatched', requestIds: [] })
        expect(mocks.addSignRequest).not.toHaveBeenCalled()
    })

    // A caller can dispatch after an await, past the render it was given.
    it('reads the queue as of the latest render', () => {
        mocks.localUnsignedSigners.mockReturnValue([local('A')])
        const { result, rerender } = renderHook(() =>
            useMultisigCosignDispatch(),
        )
        const dispatch = result.current
        const queued = [{ id: 'sr-1:A' } as SignRequest]
        mocks.pending = queued
        rerender()

        dispatch(signRequest())

        expect(mocks.inFlightAddresses).toHaveBeenCalledWith(queued, 'sr-1')
    })

    it('reports notActionable and tells the user when a cosign fails validation', () => {
        mocks.localUnsignedSigners.mockReturnValue([local('A')])
        mocks.buildCosign.mockImplementationOnce(() => {
            throw new Error('not authorized by the joint account')
        })
        const { result } = renderHook(() => useMultisigCosignDispatch())

        const outcome = result.current(signRequest())

        expect(outcome).toEqual({ kind: 'notActionable' })
        expect(mocks.addSignRequest).not.toHaveBeenCalled()
        expect(mocks.errorToast).toHaveBeenCalledTimes(1)
    })
})
