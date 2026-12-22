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

// Phase 2 — ARC-60 (Sign-In With Algorand) signing review. Exercises the
// Arc60SigningScreen happy path (valid SIWA → sign → signature callback) and
// the verified-origin ↔ SIWA-domain mismatch warning on the webview path.

import {
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest'

import { renderHook } from '@testing-library/react'

import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import {
    resetTestDatabase,
    seedAlgoAsset,
    setupTestDatabase,
    teardownTestDatabase,
} from '@test-utils/database-setup'
import {
    buildArc60SignRequest,
    drainPendingSignRequests,
    fireEvent,
    renderSignReview,
    screen,
    waitFor,
    REVIEW_SIGNER_ADDRESS,
    REVIEW_RECEIVER_ADDRESS,
    seedAlgo25Signer,
    seedQuantumSigner,
} from '@test-utils/signing-review'
import {
    useAccountChainStateStore,
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { enqueueInboundRequest } from '@perawallet/wallet-core-connections'
import type { SignRequest } from '@perawallet/wallet-core-signing'
import { seedAuthority } from '@test-utils/algorandAccountsAdapter'
import { encodeAlgorandAddress } from '@perawallet/wallet-core-chain-algorand/blockchain'
import { useKMS } from '@perawallet/wallet-core-kms'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { addressOf, keyPairIdOf } from './__fixtures__/accounts'

// The test keystore's ed25519 `sign()` returns a fixed-length stub regardless
// of key, so which key signed is only observable by spying on the keystore
// primitive and inspecting the childKeyId it was called with.
const REKEYED_SIGNER_ADDRESS = REVIEW_RECEIVER_ADDRESS
const AUTH_ADDRESS = REVIEW_SIGNER_ADDRESS

describe('Flow: ARC-60 (SIWA) signing review', () => {
    beforeAll(async () => {
        await setupTestDatabase()
    })
    afterAll(async () => {
        await teardownTestDatabase()
    })

    beforeEach(async () => {
        drainPendingSignRequests()
        await resetTestDatabase()
        await seedAlgoAsset('mainnet')
        resetTestKeystore()
        useAccountsStore.getState().setAccounts([])
        useAccountChainStateStore.getState().resetState()
        await seedAlgo25Signer()
    })

    it('signs a valid SIWA request for the connected account and delivers the signature', async () => {
        const { request } = buildArc60SignRequest()
        const addSignRequest = vi.fn<(request: SignRequest) => void>()
        const respond = vi.fn(async () => {})
        const reject = vi.fn(async () => {})

        enqueueInboundRequest(
            {
                kind: 'request',
                connectionId: 'arc60-connection',
                correlationId: 'arc60-request',
                chainId: request.chainId,
                sourceType: 'webview',
                authorizedAccounts: [REVIEW_SIGNER_ADDRESS],
                peer: { name: 'ARC-60', url: 'https://arc60.io' },
                verifiedOrigin: 'https://arc60.io/login',
                operation: {
                    type: 'sign-data',
                    payload: {
                        type: 'auth-data',
                        authData: request.authData,
                        metadata: request.metadata,
                    },
                },
                respond,
                reject,
            },
            {
                accounts: useAccountsStore.getState().accounts,
                transactionSigning: new Map(),
                pendingRequests: new Map(),
                addSignRequest,
                removeSignRequest: vi.fn(),
                isSignRequestPending: () => true,
                isSignRequestPastApproval: () => false,
            },
        )

        expect(addSignRequest).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                type: 'auth-data',
                authData: expect.objectContaining({
                    signer: REVIEW_SIGNER_ADDRESS,
                }),
            }),
        )
        const { confirm } = renderSignReview(addSignRequest.mock.calls[0][0])

        await waitFor(
            () => {
                expect(screen.getByTestId('arc60-confirm-slide')).toBeTruthy()
            },
            { timeout: 10_000 },
        )
        // Origin matches the SIWA domain → no warning.
        expect(screen.queryByTestId('arc60-origin-mismatch-warning')).toBeNull()

        confirm('arc60-confirm-slide')

        await waitFor(
            () => {
                expect(respond).toHaveBeenCalledExactlyOnceWith({
                    type: 'sign-data',
                    signatures: [expect.any(Uint8Array)],
                })
            },
            { timeout: 10_000 },
        )
        expect(reject).not.toHaveBeenCalled()
    })

    it('names the domain being signed in to and the dApp asking for it', async () => {
        const { request } = buildArc60SignRequest({
            domain: 'exchange.example',
            sourceType: 'walletconnect',
            overrides: {
                sourceMetadata: {
                    name: 'Another dApp',
                    url: 'https://another.example',
                },
            },
        })
        renderSignReview(request)

        const domain = await screen.findByTestId(
            'arc60_domain',
            {},
            { timeout: 10_000 },
        )
        expect(domain.textContent).toContain('exchange.example')
        expect(screen.getByText('Another dApp')).toBeTruthy()
        expect(screen.getByText('https://another.example')).toBeTruthy()
        expect(screen.queryByTestId('arc60_address')).toBeNull()
    })

    it('rejects a SIWA request when the user cancels', async () => {
        const { request, approve, reject } = buildArc60SignRequest()

        renderSignReview(request)

        await waitFor(
            () => {
                expect(screen.getByTestId('arc60-confirm-slide')).toBeTruthy()
            },
            { timeout: 10_000 },
        )

        fireEvent.click(screen.getByTestId('arc60-reject-button'))

        await waitFor(
            () => {
                expect(reject).toHaveBeenCalled()
            },
            { timeout: 10_000 },
        )
        expect(approve).not.toHaveBeenCalled()
    })

    it('Given a grant covering only the auth account, when a SIWA request signs in as an account rekeyed to it, then the wallet rejects it without opening a review', async () => {
        const authSigner = await seedAlgo25Signer()
        const rekeyedAccount: WalletAccount = {
            id: 'ungranted-rekeyed-account',
            custody: { kind: 'watch' },
            chains: { algorand: { address: REKEYED_SIGNER_ADDRESS } },
            name: 'Ungranted rekeyed account',
        }
        seedAuthority(REKEYED_SIGNER_ADDRESS, AUTH_ADDRESS)
        useAccountsStore.getState().setAccounts([rekeyedAccount, authSigner])
        const { request } = buildArc60SignRequest({
            signer: AUTH_ADDRESS,
            accountAddress: REKEYED_SIGNER_ADDRESS,
        })
        const addSignRequest = vi.fn<(request: SignRequest) => void>()
        const respond = vi.fn(async () => {})
        const reject = vi.fn(async () => {})

        enqueueInboundRequest(
            {
                kind: 'request',
                connectionId: 'arc60-connection',
                correlationId: 'arc60-ungranted-subject',
                chainId: request.chainId,
                sourceType: 'webview',
                authorizedAccounts: [AUTH_ADDRESS],
                peer: { name: 'ARC-60', url: 'https://arc60.io' },
                verifiedOrigin: 'https://arc60.io/login',
                operation: {
                    type: 'sign-data',
                    payload: {
                        type: 'auth-data',
                        authData: request.authData,
                        metadata: request.metadata,
                    },
                },
                respond,
                reject,
            },
            {
                accounts: useAccountsStore.getState().accounts,
                transactionSigning: new Map(),
                pendingRequests: new Map(),
                addSignRequest,
                removeSignRequest: vi.fn(),
                isSignRequestPending: () => true,
                isSignRequestPastApproval: () => false,
            },
        )

        await waitFor(() => {
            expect(reject).toHaveBeenCalled()
        })
        expect(addSignRequest).not.toHaveBeenCalled()
        expect(respond).not.toHaveBeenCalled()
    })

    it('shows the origin-mismatch warning when the verified origin differs from the SIWA domain', async () => {
        const { request, reject } = buildArc60SignRequest({
            domain: 'trusted-exchange.com',
            verifiedOrigin: 'https://evil.example/phish',
        })

        const view = renderSignReview(request)

        await waitFor(
            () => {
                expect(
                    screen.getByTestId('arc60-origin-mismatch-warning'),
                ).toBeTruthy()
            },
            { timeout: 10_000 },
        )

        // Settle the request so the pipeline is clean for the next test.
        view.reject()
        await waitFor(
            () => {
                expect(reject).toHaveBeenCalled()
            },
            { timeout: 10_000 },
        )
    })

    it('blocks a quantum signer with a terminal notice instead of the confirm control', async () => {
        const quantum = await seedQuantumSigner()
        const { request, approve, reject } = buildArc60SignRequest({
            signer: addressOf(quantum),
        })

        renderSignReview(request)

        await waitFor(
            () => {
                expect(screen.getByTestId('arc60-quantum-blocked')).toBeTruthy()
            },
            { timeout: 10_000 },
        )
        // The harness renders i18n keys verbatim, so assert on the key.
        expect(
            screen.getByText('quantum.data_signing_unsupported.title'),
        ).toBeTruthy()
        expect(screen.queryByTestId('arc60-confirm-slide')).toBeNull()

        fireEvent.click(screen.getByText('common.close.label'))

        await waitFor(
            () => {
                expect(reject).toHaveBeenCalled()
            },
            { timeout: 10_000 },
        )
        expect(approve).not.toHaveBeenCalled()
    })

    it('Given a SIWA request whose signer is a keyless rekeyed account, when the review opens, then the wallet refuses the signer and never signs with the auth account', async () => {
        // An ARC-60 signature verifies against `signer`'s own public key.
        // The auth account's key cannot stand in for a keyless signer: the
        // dApp would receive a signature every verifier rejects.
        const authSigner = await seedAlgo25Signer()
        const rekeyedSigner: WalletAccount = {
            id: 'rekeyed-arc60-signer',
            custody: { kind: 'watch' },
            chains: { algorand: { address: REKEYED_SIGNER_ADDRESS } },
            name: 'Rekeyed SIWA signer',
        }
        seedAuthority(REKEYED_SIGNER_ADDRESS, AUTH_ADDRESS)
        useAccountsStore.getState().setAccounts([rekeyedSigner, authSigner])

        const { request, approve, error } = buildArc60SignRequest({
            domain: 'arc60.io',
            signer: REKEYED_SIGNER_ADDRESS,
        })

        const signSpy = vi.spyOn(getProvider().key.store, 'sign')

        renderSignReview(request)

        // The pipeline refuses the signer at dispatch, before any key is
        // touched: the request's error callback fires and the overlay
        // shows the failed view instead of a confirm control.
        await waitFor(
            () => {
                expect(error).toHaveBeenCalled()
            },
            { timeout: 10_000 },
        )
        expect(String(error.mock.calls[0][0])).toMatch(
            /Cannot sign with account/,
        )
        expect(screen.queryByTestId('arc60-confirm-slide')).toBeNull()
        expect(signSpy).not.toHaveBeenCalled()
        expect(approve).not.toHaveBeenCalled()

        signSpy.mockRestore()
    })

    it('Given a SIWA request whose signer is rekeyed but still holds its own key, when the user confirms, then the wallet refuses: control moved to the auth account', async () => {
        const authSigner = await seedAlgo25Signer()
        const { result: kms } = renderHook(() => useKMS())
        const ownKey = await kms.current.createAlgo25Key()
        const ownAddress = encodeAlgorandAddress(ownKey.publicKey)
        const rekeyedSigner: WalletAccount = {
            id: 'rekeyed-with-own-key',
            custody: { kind: 'local', seed: null },
            chains: {
                algorand: {
                    address: ownAddress,
                    keyPairId: ownKey.seedKey.id ?? '',
                },
            },
            name: 'Rekeyed SIWA signer with key',
        }
        seedAuthority(ownAddress, AUTH_ADDRESS)
        useAccountsStore.getState().setAccounts([rekeyedSigner, authSigner])

        const { request, approve, error } = buildArc60SignRequest({
            domain: 'arc60.io',
            signer: ownAddress,
        })

        const signSpy = vi.spyOn(getProvider().key.store, 'sign')

        const { confirm } = renderSignReview(request)

        await waitFor(
            () => {
                expect(screen.getByTestId('arc60-confirm-slide')).toBeTruthy()
            },
            { timeout: 10_000 },
        )

        confirm('arc60-confirm-slide')

        // The old key is refused at sign time as ERROR_INVALID_SIGNER; the
        // dApp has to name the auth address as `signer` instead.
        await waitFor(
            () => {
                expect(error).toHaveBeenCalled()
            },
            { timeout: 10_000 },
        )
        expect(String(error.mock.calls[0][0])).toMatch(
            /rekeyed to .* the SIWA signer must be that auth address/,
        )
        expect(signSpy).not.toHaveBeenCalled()
        expect(approve).not.toHaveBeenCalled()

        signSpy.mockRestore()
    })

    it('Given a SIWA request naming the auth account as signer and the rekeyed account as account_address, when the user confirms, then the auth key signs', async () => {
        const authSigner = await seedAlgo25Signer()
        const rekeyedAccount: WalletAccount = {
            id: 'rekeyed-arc60-account',
            custody: { kind: 'watch' },
            chains: { algorand: { address: REKEYED_SIGNER_ADDRESS } },
            name: 'Rekeyed SIWA account',
        }
        seedAuthority(REKEYED_SIGNER_ADDRESS, AUTH_ADDRESS)
        useAccountsStore.getState().setAccounts([rekeyedAccount, authSigner])

        const { request, approve, reject } = buildArc60SignRequest({
            domain: 'arc60.io',
            signer: AUTH_ADDRESS,
            accountAddress: REKEYED_SIGNER_ADDRESS,
        })

        const signSpy = vi.spyOn(getProvider().key.store, 'sign')

        const { confirm } = renderSignReview(request)

        await waitFor(
            () => {
                expect(screen.getByTestId('arc60-confirm-slide')).toBeTruthy()
            },
            { timeout: 10_000 },
        )

        expect(screen.getByTestId('arc60_address').textContent).toContain(
            REKEYED_SIGNER_ADDRESS,
        )

        confirm('arc60-confirm-slide')

        await waitFor(
            () => {
                expect(approve).toHaveBeenCalled()
            },
            { timeout: 10_000 },
        )
        expect(reject).not.toHaveBeenCalled()

        const delivered = approve.mock.calls[0][0]
        expect(delivered[0].signer).toBe(AUTH_ADDRESS)
        expect(signSpy).toHaveBeenCalledTimes(1)
        expect(signSpy.mock.calls[0][0]).toBe(keyPairIdOf(authSigner))

        signSpy.mockRestore()
    })
})
