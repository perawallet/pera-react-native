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

import { renderHook, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { DelegationTargetNotFoundError } from '@perawallet/wallet-core-accounts'
import { i18nKey } from '@perawallet/wallet-core-chain-contract'
import type { SignRequestStatus } from '@perawallet/wallet-core-multisig'
import {
    DeviceProofError,
    SignerKeyMissingError,
    type SignRequest,
} from '@perawallet/wallet-core-signing'
import { useSignRequestFailure } from '../useSignRequestFailure'

const mockConfig = vi.hoisted(() => ({ debugEnabled: false }))
const mocks = vi.hoisted(() => ({
    invalidateQueries: vi.fn(),
    useSignRequestDetailQuery: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-config', () => ({
    config: mockConfig,
    deploymentOf: () => 'live',
}))

// The global mock in vitest.setup.ts omits this class, and `instanceof` needs
// the same identity the hook imports — so re-mock the module here.
vi.mock('@perawallet/wallet-core-accounts', () => ({
    DelegationTargetNotFoundError: class DelegationTargetNotFoundError extends Error {
        readonly metadata: { params: { authorityAddress: string } }
        constructor(authorityAddress: string) {
            super(`Rekey target ${authorityAddress} not found`)
            this.metadata = { params: { authorityAddress } }
        }
    },
}))

const mockT = vi.hoisted(() => vi.fn((key: string) => key))
vi.mock('@hooks/useLanguage', () => ({
    useLanguage: () => ({ t: mockT }),
}))

vi.mock('@perawallet/wallet-core-chain-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-chain-shared')
    >()),
    useSelectedScope: (chainId: string) => ({ chainId, networkId: 'mainnet' }),
}))

vi.mock('@perawallet/wallet-core-device', () => ({
    useDeploymentDeviceID: () => 'device-1',
}))

vi.mock('@perawallet/wallet-core-multisig', () => ({
    getSignRequestDetailQueryKey: (scope: unknown, id: string) => [
        'signRequestDetail',
        scope,
        id,
    ],
    useSignRequestDetailQuery: (params: unknown) =>
        mocks.useSignRequestDetailQuery(params),
}))

vi.mock('@tanstack/react-query', () => ({
    useQueryClient: () => ({ invalidateQueries: mocks.invalidateQueries }),
}))

// `instanceof` needs the same class identity the hook and resolveErrorCopy
// import, so both must resolve to this mock.
vi.mock('@perawallet/wallet-core-signing', async () => ({
    DeviceProofError: class DeviceProofError
        extends (await import('@perawallet/wallet-core-shared')).AppError
    {
        constructor() {
            super('not confirmed', {
                titleKey: i18nKey('errors.device_proof.title'),
                messageKey: i18nKey('errors.device_proof.body'),
            })
        }
    },
    chainIdOfSignRequest: (request: {
        txs: [{ scope: { chainId: string } }]
    }) => request.txs[0].scope.chainId,
    scopeOfSignRequest: (request: { txs: [{ scope: unknown }] }) =>
        request.txs[0].scope,
    SubmissionError: class SubmissionError extends Error {
        readonly metadata = { retryable: true }
        constructor(
            readonly txIds: string[],
            readonly classification: string,
            readonly nodeError: unknown,
        ) {
            super(`Submission ${classification}`)
        }
    },
    SignerKeyMissingError: class SignerKeyMissingError extends Error {
        readonly metadata: { params: { address: string } }
        constructor(address: string) {
            super(`Cannot sign with account ${address}`)
            this.metadata = { params: { address } }
        }
    },
}))

vi.mock('@hooks/useNodeErrorMessage', () => ({
    useNodeErrorMessage: () => ({
        getMessage: (err: unknown) =>
            err instanceof Error && err.message === 'overspend'
                ? {
                      title: 'errors.algod.overspend.title',
                      body: 'errors.algod.overspend.body',
                  }
                : undefined,
    }),
}))

const ALGO_SCOPE = { chainId: 'algorand', networkId: 'mainnet' }
const ETH_SCOPE = { chainId: 'ethereum', networkId: 'sepolia' }

const COSIGN_REQUEST = {
    id: 'req-1',
    type: 'transactions',
    transport: 'callback',
    sourceType: 'multisig-cosign',
    signRequestId: 'sr-1',
    txs: [{ scope: ALGO_SCOPE, payload: {} }],
} as unknown as SignRequest

const WALLETCONNECT_REQUEST = {
    id: 'req-2',
    type: 'transactions',
    transport: 'callback',
    sourceType: 'walletconnect',
    txs: [{ scope: ALGO_SCOPE, payload: {} }],
} as unknown as SignRequest

// WalletConnect failures render nothing here (SignRequestView.tsx routes them
// to the WC error sheet instead), so tests proving this panel's copy must use
// a source that genuinely reaches it — a deeplink request submitted via algod.
const DEEPLINK_REQUEST = {
    id: 'req-3',
    type: 'transactions',
    transport: 'network',
    sourceType: 'deeplink',
    txs: [{ scope: ALGO_SCOPE, payload: {} }],
} as unknown as SignRequest

const setStatus = (status: SignRequestStatus | null) => {
    mocks.useSignRequestDetailQuery.mockReturnValue({
        data: status ? { status } : undefined,
    })
}

describe('useSignRequestFailure', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockConfig.debugEnabled = false
        mocks.invalidateQueries.mockResolvedValue(undefined)
        setStatus(null)
    })

    it.each([
        ['confirmed', 'multisig.already_resolved.confirmed'],
        ['declined', 'multisig.already_resolved.declined'],
        ['expired', 'multisig.already_resolved.expired'],
    ])(
        'explains that a cosign failed because the request was already %s',
        async (status, keyPrefix) => {
            setStatus(status as SignRequestStatus)

            const { result } = renderHook(() =>
                useSignRequestFailure(COSIGN_REQUEST, new Error('boom')),
            )

            await waitFor(() => expect(result.current.isResolving).toBe(false))
            expect(result.current.title).toBe(`${keyPrefix}.title`)
            expect(result.current.body).toBe(`${keyPrefix}.body`)
        },
    )

    it('keeps the generic copy for a request whose broadcast genuinely failed', async () => {
        setStatus('failed')

        const { result } = renderHook(() =>
            useSignRequestFailure(COSIGN_REQUEST, new Error('boom')),
        )

        await waitFor(() => expect(result.current.isResolving).toBe(false))
        expect(result.current.title).toBe('signing.signing_failed.title')
        expect(result.current.body).toBe('signing.signing_failed.body')
    })

    it('re-reads the status before deciding, so a stale cached status cannot win', () => {
        setStatus('confirmed')

        renderHook(() =>
            useSignRequestFailure(COSIGN_REQUEST, new Error('boom')),
        )

        expect(mocks.invalidateQueries).toHaveBeenCalledWith({
            queryKey: [
                'signRequestDetail',
                { chainId: 'algorand', networkId: 'mainnet' },
                'sr-1',
            ],
        })
    })

    it("re-reads the status on the request's own chain", () => {
        const ethCosign = {
            ...COSIGN_REQUEST,
            signRequestId: 'sr-eth',
            txs: [{ scope: ETH_SCOPE, payload: {} }],
        } as unknown as SignRequest

        renderHook(() => useSignRequestFailure(ethCosign, new Error('boom')))

        expect(mocks.invalidateQueries).toHaveBeenCalledWith({
            queryKey: ['signRequestDetail', ETH_SCOPE, 'sr-eth'],
        })
    })

    it('reports resolving until the re-read settles, so the generic copy never flashes', () => {
        mocks.invalidateQueries.mockReturnValue(new Promise(() => {}))
        setStatus('confirmed')

        const { result } = renderHook(() =>
            useSignRequestFailure(COSIGN_REQUEST, new Error('boom')),
        )

        expect(result.current.isResolving).toBe(true)
    })

    it('does not re-read anything for a non-multisig request', () => {
        const { result } = renderHook(() =>
            useSignRequestFailure(WALLETCONNECT_REQUEST, new Error('boom')),
        )

        expect(mocks.invalidateQueries).not.toHaveBeenCalled()
        expect(result.current.isResolving).toBe(false)
        expect(result.current.body).toBe('signing.signing_failed.body')
    })

    it('still explains a missing rekey target', () => {
        const { result } = renderHook(() =>
            useSignRequestFailure(
                WALLETCONNECT_REQUEST,
                new DelegationTargetNotFoundError('AUTH_ADDR'),
            ),
        )

        expect(result.current.body).toBe(
            'signing.cannot_sign.rekeyed_auth_missing_body',
        )
        expect(mockT).toHaveBeenCalledWith(
            'signing.cannot_sign.rekeyed_auth_missing_body',
            { authAddress: 'AUTH_ADDR' },
        )
    })

    it('explains a named signer whose own key the wallet lacks', () => {
        const { result } = renderHook(() =>
            useSignRequestFailure(
                WALLETCONNECT_REQUEST,
                new SignerKeyMissingError('NAMED_SIGNER'),
            ),
        )

        expect(mockT).toHaveBeenCalledWith(
            'signing.cannot_sign.signer_key_missing_body',
            { authAddress: 'NAMED_SIGNER' },
        )
        expect(result.current.body).toBe(
            'signing.cannot_sign.signer_key_missing_body',
        )
    })

    it('surfaces the raw error message in debug builds', () => {
        mockConfig.debugEnabled = true

        const { result } = renderHook(() =>
            useSignRequestFailure(WALLETCONNECT_REQUEST, new Error('raw boom')),
        )

        expect(result.current.body).toBe('raw boom')
    })

    it('prefers the already-resolved explanation over the raw debug message', async () => {
        mockConfig.debugEnabled = true
        setStatus('confirmed')

        const { result } = renderHook(() =>
            useSignRequestFailure(COSIGN_REQUEST, new Error('raw boom')),
        )

        await waitFor(() => expect(result.current.isResolving).toBe(false))
        expect(result.current.body).toBe(
            'multisig.already_resolved.confirmed.body',
        )
    })

    it('names an account that could not be confirmed', () => {
        const { result } = renderHook(() =>
            useSignRequestFailure(
                DEEPLINK_REQUEST,
                new DeviceProofError('refused'),
            ),
        )

        expect(result.current).toEqual({
            isResolving: false,
            title: 'errors.device_proof.title',
            body: 'errors.device_proof.body',
        })
    })

    it('reports an unverified submission as status-unknown rather than failed', async () => {
        // The transaction may be on chain (lost response, timeout) and the
        // pipeline's landing probe already came up empty — "failed" would be a lie.
        const { SubmissionError } =
            await import('@perawallet/wallet-core-signing')
        const error = new (SubmissionError as unknown as new (
            txIds: string[],
            classification: string,
            nodeError: unknown,
        ) => Error)(
            ['TXID'],
            'unknown-outcome',
            new Error('network_unavailable'),
        )

        const { result } = renderHook(() =>
            useSignRequestFailure(DEEPLINK_REQUEST, error as Error),
        )

        expect(result.current.title).toBe(
            'errors.submission.unknown_outcome.title',
        )
        expect(result.current.body).toBe(
            'errors.submission.unknown_outcome.body',
        )
    })

    it('uses the specific algod copy for a definitive node rejection', async () => {
        const { SubmissionError } =
            await import('@perawallet/wallet-core-signing')
        const error = new (SubmissionError as unknown as new (
            txIds: string[],
            classification: string,
            nodeError: unknown,
        ) => Error)(['TXID'], 'rejected-by-node', new Error('overspend'))

        const { result } = renderHook(() =>
            useSignRequestFailure(DEEPLINK_REQUEST, error as Error),
        )

        expect(result.current.title).toBe('errors.algod.overspend.title')
    })

    it('surfaces the raw submission message in debug builds', async () => {
        mockConfig.debugEnabled = true
        const { SubmissionError } =
            await import('@perawallet/wallet-core-signing')
        const error = new (SubmissionError as unknown as new (
            txIds: string[],
            classification: string,
            nodeError: unknown,
        ) => Error)(
            ['TXID'],
            'unknown-outcome',
            new Error('network_unavailable'),
        )

        const { result } = renderHook(() =>
            useSignRequestFailure(DEEPLINK_REQUEST, error as Error),
        )

        expect(result.current.body).toBe(error.message)
        // Release-only classification copy must not leak into debug builds.
        expect(result.current.body).not.toBe(
            'errors.submission.unknown_outcome.body',
        )
    })
})
