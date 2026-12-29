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

import { i18nKey } from '@perawallet/wallet-core-chain-contract'
import { renderHook } from '@test-utils/render'
import { act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
    AutoDrawDelegationRejectedError,
    AutoDrawProgramUnverifiedError,
    AutoDrawTealUnverifiedError,
    CardAccountLinkedElsewhereError,
    CardAutoFundingOffUnconfirmedError,
    CardCreateInProgressError,
    CardEscrowOtherNetworkError,
    CardCreateUnavailableError,
    CardEarlierTransactionPendingError,
    CardOwnershipProofRejectedError,
    CardSetupIncompleteError,
} from '@perawallet/wallet-core-card'
import {
    NoConnectionError,
    PeraNetworkError,
} from '@perawallet/wallet-core-shared'
import { FeeDelegationUnavailableError } from '@perawallet/wallet-core-chain-algorand/fee-delegation'
import {
    SubmissionError,
    UserRejectedSigningError,
} from '@perawallet/wallet-core-signing'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'

const mocks = vi.hoisted(() => ({
    errorToast: vi.fn(),
    infoToast: vi.fn(),
}))

// The suite-wide stub short-circuits the node-error parser the card adapter
// reads to `unknown_node_error`; this file asserts on the real parser's codes.
vi.mock('@perawallet/wallet-core-chain-algorand/blockchain', async () =>
    vi.importActual<
        typeof import('@perawallet/wallet-core-chain-algorand/blockchain')
    >('@perawallet/wallet-core-chain-algorand/blockchain'),
)

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({
        infoToast: mocks.infoToast,
        errorToast: mocks.errorToast,
        showToast: vi.fn(),
        successToast: vi.fn(),
    }),
}))

import { resolveCardErrorCopy, useCardErrorToast } from '../useCardErrorToast'
import { registerAlgorandCardAdapter } from '@test-utils/cardChainAdapter'

const SCOPE = { chainId: ALGORAND_CHAIN_ID, networkId: 'mainnet' } as const

beforeEach(() => {
    registerAlgorandCardAdapter()
})

describe('useCardErrorToast', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it.each([
        [
            'confirmation_unknown',
            'Transaction not confirmed yet',
            'peraCard.confirmation_pending',
        ],
        [
            'network_unavailable',
            'Network request failed',
            'errors.submission.unknown_outcome',
        ],
    ])(
        'never calls an unknown outcome (%s) a failure',
        async (code, message, keyPrefix) => {
            const { result } = renderHook(() => useCardErrorToast())

            await act(async () => {
                await result.current(
                    new SubmissionError(
                        ['TX1'],
                        'unknown-outcome',
                        Object.assign(new Error(message), { code }),
                    ),
                )
            })

            expect(mocks.infoToast).toHaveBeenCalledExactlyOnceWith(
                `${keyPrefix}.title`,
                `${keyPrefix}.body`,
            )
            expect(mocks.errorToast).not.toHaveBeenCalled()
        },
    )

    it.each(['confirmation_unknown', 'submit_unanswered'])(
        'says auto funding may still be on when turning it off is unconfirmed (%s)',
        async code => {
            const { result } = renderHook(() => useCardErrorToast())

            await act(async () => {
                await result.current(
                    new CardAutoFundingOffUnconfirmedError(
                        ['TX1'],
                        'unknown-outcome',
                        Object.assign(new Error('late'), { code }),
                    ),
                )
            })

            expect(mocks.infoToast).toHaveBeenCalledExactlyOnceWith(
                'peraCard.auto_funding_off_pending.title',
                'peraCard.auto_funding_off_pending.body',
            )
            expect(mocks.errorToast).not.toHaveBeenCalled()
        },
    )

    it('says a transaction blocked by an earlier one was not sent', async () => {
        const { result } = renderHook(() => useCardErrorToast())

        await act(async () => {
            await result.current(new CardEarlierTransactionPendingError())
        })

        expect(mocks.infoToast).toHaveBeenCalledExactlyOnceWith(
            'peraCard.earlier_transaction_pending.title',
            'peraCard.earlier_transaction_pending.body',
        )
        expect(mocks.errorToast).not.toHaveBeenCalled()
    })

    it('surfaces the backend message when present', async () => {
        const { result } = renderHook(() => useCardErrorToast())

        await act(async () => {
            // ky HTTPError shape: status in `response`, parsed body in `data`.
            await result.current({
                response: { status: 400 },
                data: { message: "user doesn't have a card" },
            })
        })

        expect(mocks.errorToast).toHaveBeenCalledWith(
            expect.any(String),
            "user doesn't have a card",
        )
    })

    it('falls back to a generic body when the error has no message', async () => {
        const { result } = renderHook(() => useCardErrorToast())

        await act(async () => {
            await result.current(new Error('boom'))
        })

        expect(mocks.errorToast).toHaveBeenCalledWith(
            'peraCard.account.error_title',
            'peraCard.account.error_body',
        )
    })

    it('uses the provided title/body keys for the fallback', async () => {
        const { result } = renderHook(() =>
            useCardErrorToast({
                titleKey: i18nKey('peraCard.verification.error_title'),
                bodyKey: i18nKey('peraCard.verification.error_body'),
            }),
        )

        await act(async () => {
            await result.current(new Error('boom'))
        })

        expect(mocks.errorToast).toHaveBeenCalledWith(
            'peraCard.verification.error_title',
            'peraCard.verification.error_body',
        )
    })

    it('shows localized offline copy for connectivity errors', async () => {
        const { result } = renderHook(() => useCardErrorToast())

        await act(async () => {
            await result.current(new NoConnectionError())
        })

        expect(mocks.errorToast).toHaveBeenCalledWith(
            'errors.network.no_connection.title',
            'errors.network.no_connection.body',
        )
    })

    it('shows localized offline copy for a proxy-route offline failure (PeraNetworkError)', async () => {
        const { result } = renderHook(() => useCardErrorToast())

        await act(async () => {
            await result.current(new PeraNetworkError('offline'))
        })

        expect(mocks.errorToast).toHaveBeenCalledWith(
            'errors.network.no_connection.title',
            'errors.network.no_connection.body',
        )
    })

    it('shows localized offline copy for a raw ky NetworkError (direct Baanx path)', async () => {
        const { result } = renderHook(() => useCardErrorToast())

        // ky wraps a fetch `TypeError('Network request failed')` into its own
        // `NetworkError` (name: 'NetworkError') before it escapes the client —
        // the shape direct (non-proxied) Baanx calls actually throw. `ky` isn't
        // a direct dependency of apps/mobile, so this constructs that shape
        // structurally instead of importing the real class (see
        // vitest.setup.ts's isConnectivityError stand-in, which matches on
        // `error.name === 'NetworkError'` for the same reason).
        const networkError = new Error(
            'Request failed due to a network error: GET /card',
        )
        networkError.name = 'NetworkError'

        await act(async () => {
            await result.current(networkError)
        })

        expect(mocks.errorToast).toHaveBeenCalledWith(
            'errors.network.no_connection.title',
            'errors.network.no_connection.body',
        )
    })

    it('prefers the backend message over the provided body key', async () => {
        const { result } = renderHook(() =>
            useCardErrorToast({
                titleKey: i18nKey('peraCard.verification.error_title'),
                bodyKey: i18nKey('peraCard.verification.error_body'),
            }),
        )

        await act(async () => {
            await result.current({
                response: { status: 400 },
                data: { message: 'Registration is not in the expected phase' },
            })
        })

        expect(mocks.errorToast).toHaveBeenCalledWith(
            'peraCard.verification.error_title',
            'Registration is not in the expected phase',
        )
    })

    it('shows the typed card-creation copy instead of the generic keys', async () => {
        const { result } = renderHook(() => useCardErrorToast())

        await act(async () => {
            await result.current(new CardAccountLinkedElsewhereError())
        })

        expect(mocks.errorToast).toHaveBeenCalledWith(
            'peraCard.setup_status.linked_elsewhere_error_title',
            'peraCard.setup_status.linked_elsewhere_error_body',
        )
    })

    it('lets precise copy win over shouldUseBackendMessage=false', async () => {
        const { result } = renderHook(() =>
            useCardErrorToast({
                titleKey: i18nKey('peraCard.auto_funding_signing.error_title'),
                bodyKey: i18nKey('peraCard.auto_funding_signing.error_body'),
                shouldUseBackendMessage: false,
            }),
        )

        await act(async () => {
            await result.current({
                response: { status: 400 },
                data: {
                    type: 'SIGNATURE_VERIFICATION_FAILED',
                    details: 'bad signature',
                },
            })
        })

        expect(mocks.errorToast).toHaveBeenCalledWith(
            'peraCard.account.auto_funding_rejected_title',
            'peraCard.account.auto_funding_rejected_body',
        )
    })

    it('shows the timeout copy when the request ran out of time', async () => {
        const { result } = renderHook(() => useCardErrorToast())

        await act(async () => {
            await result.current(new PeraNetworkError('timeout'))
        })

        expect(mocks.errorToast).toHaveBeenCalledWith(
            'errors.network.timeout.title',
            'errors.network.timeout.body',
        )
    })

    it("shows the unavailable copy instead of Baanx's server-error text", async () => {
        const { result } = renderHook(() => useCardErrorToast())

        await act(async () => {
            await result.current({
                response: {
                    status: 502,
                    headers: new Headers({
                        'x-correlation-id':
                            '1a2b3c4d-5e6f-4a1b-9c2d-0e1f2a3b4c5d',
                    }),
                },
                data: { message: 'Internal server error' },
            })
        })

        expect(mocks.errorToast).toHaveBeenCalledWith(
            'peraCard.service_unavailable.title',
            expect.not.stringContaining('Internal server error'),
        )
    })

    it('names a fee sponsor outage even where the caller opted out of backend messages', async () => {
        const { result } = renderHook(() =>
            useCardErrorToast({
                titleKey: i18nKey('peraCard.verification.error_title'),
                bodyKey: i18nKey('peraCard.verification.error_body'),
                shouldUseBackendMessage: false,
            }),
        )

        await act(async () => {
            await result.current(new FeeDelegationUnavailableError())
        })

        expect(mocks.errorToast).toHaveBeenCalledWith(
            'errors.fee_delegation.unavailable.title',
            'errors.fee_delegation.unavailable.body',
        )
    })

    it('stays silent when the user declined the signing prompt', async () => {
        const { result } = renderHook(() => useCardErrorToast())

        await act(async () => {
            await result.current(new UserRejectedSigningError())
        })

        expect(mocks.errorToast).not.toHaveBeenCalled()
    })
})

describe('resolveCardErrorCopy', () => {
    it.each([
        [
            new CardCreateInProgressError(),
            'peraCard.setup_status.create_in_progress',
        ],
        [
            new CardSetupIncompleteError(),
            'peraCard.setup_status.setup_incomplete_error',
        ],
        [
            new CardOwnershipProofRejectedError('ARC60_SIGNATURE_INVALID'),
            'peraCard.setup_status.create_card_account_error',
        ],
        [
            new CardCreateUnavailableError('CARD_CREATE_FAILED'),
            'peraCard.setup_status.create_card_unavailable',
        ],
        [
            new AutoDrawProgramUnverifiedError('testnet'),
            'peraCard.account.auto_funding_unavailable',
        ],
        [
            new AutoDrawTealUnverifiedError(),
            'peraCard.account.auto_funding_unavailable',
        ],
        [
            new AutoDrawDelegationRejectedError(),
            'peraCard.account.auto_funding_unavailable',
        ],
    ])('maps %s to its own copy', (error, prefix) => {
        expect(resolveCardErrorCopy(error, SCOPE)).toEqual({
            titleKey: `${prefix}_title`,
            bodyKey: `${prefix}_body`,
        })
    })

    it('says a card from another network sent nothing', () => {
        expect(
            resolveCardErrorCopy(new CardEscrowOtherNetworkError(), SCOPE),
        ).toEqual({
            titleKey: 'peraCard.escrow_other_network.title',
            bodyKey: 'peraCard.escrow_other_network.body',
        })
    })

    it('maps the escrow ownership mismatch code to the unavailable copy', () => {
        expect(
            resolveCardErrorCopy(new Error('HTTP 400'), SCOPE, {
                status: 400,
                code: 'CARD_OWNERSHIP_MISMATCH',
            }),
        ).toEqual({
            titleKey: 'peraCard.account.auto_funding_unavailable_title',
            bodyKey: 'peraCard.account.auto_funding_unavailable_body',
        })
    })

    it.each([
        // algokit wraps the node's text in its own simulate preamble, so the
        // match has to survive being mid-sentence.
        [
            'Error resolving execution info via simulate in transaction 0: transaction ABC: account 5EZXTMDYUXJTPFUL5HMNCVXOYKV33N2MPECM3DFRAPYIMN2IERNH4TVJYA balance 755288 below min 756000 (1 assets)',
        ],
        [
            'TransactionPool.Remember: transaction ABC: overspend (account 5EZXTMDYUXJTPFUL5HMNCVXOYKV33N2MPECM3DFRAPYIMN2IERNH4TVJYA, data {AccountBaseData:{MicroAlgos:{Raw:199000}}}, tried to spend {201000})',
        ],
    ])('names a fee shortfall instead of asking for a retry', message => {
        expect(resolveCardErrorCopy(new Error(message), SCOPE)).toEqual({
            titleKey: 'peraCard.account.insufficient_algo_title',
            bodyKey: 'peraCard.account.insufficient_algo_body',
        })
    })

    it('names a fee sponsor outage instead of a generic failure', () => {
        expect(
            resolveCardErrorCopy(new FeeDelegationUnavailableError(), SCOPE),
        ).toEqual({
            titleKey: 'errors.fee_delegation.unavailable.title',
            bodyKey: 'errors.fee_delegation.unavailable.body',
        })
    })

    it('leaves a TEAL rejection to the caller generic copy', () => {
        // Unreadable to a user, and the flow's own copy says more than
        // "assert failed" ever could.
        expect(
            resolveCardErrorCopy(
                new Error(
                    'logic eval error: assert failed pc=1849. Details: app=769896880',
                ),
                SCOPE,
            ),
        ).toBeUndefined()
    })

    it('returns undefined for errors it cannot name', () => {
        expect(resolveCardErrorCopy(new Error('boom'), SCOPE)).toBeUndefined()
        expect(
            resolveCardErrorCopy(new Error('boom'), SCOPE, { status: 403 }),
        ).toBeUndefined()
    })

    it('names a server error as unavailable, with the start of the correlation id as a reference', () => {
        expect(
            resolveCardErrorCopy(new Error('HTTP 503'), SCOPE, {
                status: 503,
                correlationId: '1a2b3c4d-5e6f-4a1b-9c2d-0e1f2a3b4c5d',
            }),
        ).toEqual({
            titleKey: 'peraCard.service_unavailable.title',
            bodyKey: 'peraCard.service_unavailable.body_with_reference',
            bodyValues: { reference: '1a2b3c4d' },
        })
    })

    it.each([
        'Internal server error',
        'Internal Server Error.',
        'Bad Gateway',
        'Service Unavailable',
        'something went wrong',
        'Request failed with status code 500',
    ])('treats the generic server message %j as no message', message => {
        expect(
            resolveCardErrorCopy(new Error('HTTP 500'), SCOPE, {
                status: 500,
                message,
            }),
        ).toEqual({
            titleKey: 'peraCard.service_unavailable.title',
            bodyKey: 'peraCard.service_unavailable.body',
        })
    })

    it("leaves a server error that carries Baanx's own explanation to the caller", () => {
        expect(
            resolveCardErrorCopy(new Error('HTTP 503'), SCOPE, {
                status: 503,
                message: 'Registration is temporarily unavailable',
                correlationId: '1a2b3c4d-5e6f-4a1b-9c2d-0e1f2a3b4c5d',
            }),
        ).toBeUndefined()
    })

    it('leaves the reference out when the server error has no correlation id', () => {
        expect(
            resolveCardErrorCopy(new Error('HTTP 500'), SCOPE, { status: 500 }),
        ).toEqual({
            titleKey: 'peraCard.service_unavailable.title',
            bodyKey: 'peraCard.service_unavailable.body',
        })
    })
})
