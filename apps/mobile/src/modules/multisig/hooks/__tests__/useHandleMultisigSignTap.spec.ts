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

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { type WalletAccount } from '@perawallet/wallet-core-accounts'
import type {
    MultisigSignRequest,
    SignRequestStatus,
} from '@perawallet/wallet-core-multisig'

const openSheetMock = vi.fn()
const addSignRequestMock = vi.fn()
const localUnsignedSignersMock = vi.fn<() => WalletAccount[]>(() => [])
const buildCosignArgsMock = vi.fn()
const cosignRequestStub = { id: 'cosign-stub' }
const errorToastMock = vi.fn()
const accountsMock = vi.hoisted(() => ({
    current: [] as WalletAccount[],
}))

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({ errorToast: errorToastMock }),
}))

vi.mock('../../stores/usePendingSignaturesSheetStore', () => ({
    usePendingSignaturesSheetStore: (
        selector: (state: { openSheet: typeof openSheetMock }) => unknown,
    ) => selector({ openSheet: openSheetMock }),
}))

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => {
    const actual =
        await importOriginal<
            typeof import('@perawallet/wallet-core-accounts')
        >()
    return {
        ...actual,
        useAllAccounts: () => accountsMock.current,
    }
})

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

const pendingSignRequestsMock = vi.fn<() => unknown[]>(() => [])
vi.mock('@perawallet/wallet-core-signing', () => ({
    useSigningRequest: () => ({
        addSignRequest: addSignRequestMock,
        pendingSignRequests: pendingSignRequestsMock(),
    }),
    isTransactionRequest: (request: { type?: string }) =>
        request?.type === 'transactions',
}))

vi.mock('../../utils/getLocalUnsignedSigners', () => ({
    getLocalUnsignedSigners: (...args: unknown[]) =>
        localUnsignedSignersMock(...(args as [])),
}))

vi.mock('../../utils/buildMultisigCosignRequest', () => ({
    buildMultisigCosignRequest: (
        args: Parameters<typeof buildCosignArgsMock>[0],
    ) => {
        buildCosignArgsMock(args)
        return cosignRequestStub
    },
}))

import { useHandleMultisigSignTap } from '../useHandleMultisigSignTap'

const buildSignRequest = (
    overrides: Partial<MultisigSignRequest> = {},
): MultisigSignRequest =>
    ({
        id: 'sr-9',
        status: 'pending',
        type: 'async',
        createdAt: new Date('2026-05-06T09:00:00Z'),
        expectedExpireDatetime: new Date('2026-05-06T11:00:00Z'),
        failReasonDisplay: null,
        proposerAddress: null,
        multisigAccount: {
            customId: 'm-1',
            createdAt: new Date('2026-05-06T09:00:00Z'),
            address: 'MULTISIG',
            version: 1,
            threshold: 2,
            participantAddresses: ['A', 'B', 'C'],
        },
        transactionLists: [
            {
                id: 'txl-1',
                rawTransactions: ['tx'],
                firstValidBlock: 1,
                lastValidBlock: 100,
                expectedExpireDatetime: new Date('2026-05-06T11:00:00Z'),
                responses: [],
            },
        ],
        ...overrides,
    }) as unknown as MultisigSignRequest

const buildAccount = (address: string): WalletAccount => ({
    id: `algo25-${address}`,
    name: '',
    custody: { kind: 'local', seed: null },
    chains: { algorand: { address: address, keyPairId: `kp-${address}` } },
})

const buildHardwareAccount = (address: string): WalletAccount => ({
    id: `hardware-${address}`,
    name: '',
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

describe('useHandleMultisigSignTap', () => {
    beforeEach(() => {
        openSheetMock.mockClear()
        addSignRequestMock.mockClear()
        buildCosignArgsMock.mockClear()
        errorToastMock.mockClear()
        accountsMock.current = [buildAccount('LOCAL')]
        localUnsignedSignersMock.mockReset()
        localUnsignedSignersMock.mockReturnValue([])
        pendingSignRequestsMock.mockReturnValue([])
    })

    it.each<SignRequestStatus>(['pending', 'ready'])(
        'dispatches a cosign SignRequest for status %s when a local signer is unsigned and does NOT open the pending sheet',
        status => {
            localUnsignedSignersMock.mockReturnValue([buildAccount('A')])

            const { result } = renderHook(() => useHandleMultisigSignTap())
            const signRequest = buildSignRequest({ id: 'sr-1', status })
            result.current(signRequest)

            expect(buildCosignArgsMock).toHaveBeenCalledTimes(1)
            expect(buildCosignArgsMock).toHaveBeenCalledWith({
                signRequest,
                signerAddress: 'A',
                scope: expect.objectContaining({ chainId: 'algorand' }),
                localAccounts: accountsMock.current,
            })
            expect(addSignRequestMock).toHaveBeenCalledTimes(1)
            expect(addSignRequestMock).toHaveBeenCalledWith(cosignRequestStub)
            expect(openSheetMock).not.toHaveBeenCalled()
        },
    )

    it('tells the user when a cosign request fails validation', () => {
        localUnsignedSignersMock.mockReturnValue([buildAccount('A')])
        buildCosignArgsMock.mockImplementationOnce(() => {
            throw new Error('not authorized by the joint account')
        })

        const { result } = renderHook(() => useHandleMultisigSignTap())
        result.current(buildSignRequest({ status: 'pending' }))

        expect(addSignRequestMock).not.toHaveBeenCalled()
        expect(errorToastMock).toHaveBeenCalledTimes(1)
    })

    it('dispatches one cosign per local unsigned signer in order', () => {
        localUnsignedSignersMock.mockReturnValue([
            buildAccount('A'),
            buildAccount('B'),
        ])

        const { result } = renderHook(() => useHandleMultisigSignTap())
        result.current(buildSignRequest({ status: 'pending' }))

        expect(buildCosignArgsMock).toHaveBeenCalledTimes(2)
        expect(
            (
                buildCosignArgsMock.mock.calls[0]![0] as {
                    signerAddress: string
                }
            ).signerAddress,
        ).toBe('A')
        expect(
            (
                buildCosignArgsMock.mock.calls[1]![0] as {
                    signerAddress: string
                }
            ).signerAddress,
        ).toBe('B')
        expect(addSignRequestMock).toHaveBeenCalledTimes(2)
        expect(addSignRequestMock).toHaveBeenNthCalledWith(1, cosignRequestStub)
        expect(addSignRequestMock).toHaveBeenNthCalledWith(2, cosignRequestStub)
        expect(openSheetMock).not.toHaveBeenCalled()
    })

    it('opens the pending sheet when status is actionable but no local signer is unsigned', () => {
        localUnsignedSignersMock.mockReturnValue([])

        const { result } = renderHook(() => useHandleMultisigSignTap())
        result.current(buildSignRequest({ id: 'sr-42', status: 'pending' }))

        expect(openSheetMock).toHaveBeenCalledTimes(1)
        expect(openSheetMock).toHaveBeenCalledWith('sr-42', 'algorand')
        expect(addSignRequestMock).not.toHaveBeenCalled()
        expect(buildCosignArgsMock).not.toHaveBeenCalled()
    })

    it.each<SignRequestStatus>([
        'submitting',
        'confirmed',
        'failed',
        'expired',
        'declined',
    ])(
        'opens the pending sheet for non-actionable status %s even when a local signer is present',
        status => {
            localUnsignedSignersMock.mockReturnValue([buildAccount('A')])

            const { result } = renderHook(() => useHandleMultisigSignTap())
            result.current(buildSignRequest({ id: `sr-${status}`, status }))

            expect(openSheetMock).toHaveBeenCalledWith(
                `sr-${status}`,
                'algorand',
            )
            expect(addSignRequestMock).not.toHaveBeenCalled()
            expect(buildCosignArgsMock).not.toHaveBeenCalled()
            expect(localUnsignedSignersMock).not.toHaveBeenCalled()
        },
    )

    it('opens the pending sheet when transactionLists is empty (no local unsigned signers resolvable)', () => {
        localUnsignedSignersMock.mockReturnValue([])

        const { result } = renderHook(() => useHandleMultisigSignTap())
        result.current(
            buildSignRequest({
                id: 'sr-empty',
                status: 'pending',
                transactionLists: [],
            }),
        )

        expect(openSheetMock).toHaveBeenCalledWith('sr-empty', 'algorand')
        expect(addSignRequestMock).not.toHaveBeenCalled()
    })

    it('opens the pending sheet WITHOUT dispatching local-key cosigns when hardware participants are also unsigned', () => {
        // Mixed case: dispatching the local-key cosign here would surface a
        // review sheet *under* the pending sheet with no Sign tap. The pending
        // sheet owns the flow — local-key signing waits for the footer Sign,
        // and Ledger participants sign via their per-row Sign button.
        localUnsignedSignersMock.mockReturnValue([
            buildAccount('A'),
            buildHardwareAccount('L'),
        ])

        const { result } = renderHook(() => useHandleMultisigSignTap())
        result.current(buildSignRequest({ id: 'sr-mixed', status: 'pending' }))

        expect(addSignRequestMock).not.toHaveBeenCalled()
        expect(buildCosignArgsMock).not.toHaveBeenCalled()
        expect(openSheetMock).toHaveBeenCalledWith('sr-mixed', 'algorand')
    })

    it('caps the shortcut dispatch at the signatures still needed', () => {
        // threshold 1, nothing signed → only ONE cosign fires even though the
        // device holds three local participants.
        localUnsignedSignersMock.mockReturnValue([
            buildAccount('A'),
            buildAccount('B'),
            buildAccount('C'),
        ])

        const { result } = renderHook(() => useHandleMultisigSignTap())
        result.current(
            buildSignRequest({
                id: 'sr-cap',
                status: 'pending',
                multisigAccount: {
                    customId: 'm-1',
                    createdAt: new Date('2026-05-06T09:00:00Z'),
                    address: 'MULTISIG',
                    version: 1,
                    threshold: 1,
                    participantAddresses: ['A', 'B', 'C'],
                },
            }),
        )

        expect(addSignRequestMock).toHaveBeenCalledTimes(1)
        expect(
            (
                buildCosignArgsMock.mock.calls[0]![0] as {
                    signerAddress: string
                }
            ).signerAddress,
        ).toBe('A')
        expect(openSheetMock).not.toHaveBeenCalled()
    })

    it('opens the pending sheet when no more signatures are needed', () => {
        localUnsignedSignersMock.mockReturnValue([buildAccount('B')])

        const { result } = renderHook(() => useHandleMultisigSignTap())
        const base = buildSignRequest()
        result.current(
            buildSignRequest({
                id: 'sr-enough',
                status: 'ready',
                multisigAccount: {
                    ...base.multisigAccount,
                    participantAddresses: ['A', 'B', 'A'],
                },
                transactionLists: [
                    {
                        ...base.transactionLists[0]!,
                        responses: [{ address: 'A', response: 'signed' }],
                    },
                ],
            }),
        )

        expect(addSignRequestMock).not.toHaveBeenCalled()
        expect(openSheetMock).toHaveBeenCalledWith('sr-enough', 'algorand')
    })

    it('opens the pending sheet WITHOUT dispatching anything when only hardware participants are unsigned', () => {
        localUnsignedSignersMock.mockReturnValue([buildHardwareAccount('L')])

        const { result } = renderHook(() => useHandleMultisigSignTap())
        result.current(
            buildSignRequest({ id: 'sr-hw-only', status: 'pending' }),
        )

        expect(addSignRequestMock).not.toHaveBeenCalled()
        expect(buildCosignArgsMock).not.toHaveBeenCalled()
        expect(openSheetMock).toHaveBeenCalledWith('sr-hw-only', 'algorand')
    })
    it('resolves the chain from a participant held on Ethereum', () => {
        accountsMock.current = [
            {
                id: 'eth-A',
                name: '',
                custody: { kind: 'local', seed: null },
                chains: { ethereum: { address: 'A', keyPairId: 'kp-A' } },
            },
        ]
        localUnsignedSignersMock.mockReturnValue([])
        const { result } = renderHook(() => useHandleMultisigSignTap())

        result.current(buildSignRequest({ id: 'sr-eth' }))

        expect(localUnsignedSignersMock).toHaveBeenCalledWith(
            expect.anything(),
            accountsMock.current,
            'ethereum',
        )
        expect(openSheetMock).toHaveBeenCalledWith('sr-eth', 'ethereum')
    })

    it('resolves the chain from a participant held on Algorand', () => {
        accountsMock.current = [buildAccount('B')]
        const { result } = renderHook(() => useHandleMultisigSignTap())

        result.current(buildSignRequest({ id: 'sr-algo' }))

        expect(openSheetMock).toHaveBeenCalledWith('sr-algo', 'algorand')
    })
})
