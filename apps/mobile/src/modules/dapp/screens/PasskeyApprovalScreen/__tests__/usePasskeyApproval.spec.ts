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

import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getPasskeyAnchorSeedIds } from '@perawallet/wallet-core-accounts'
import { APPROVAL_SUCCESS_CLOSE_DELAY_MS } from '@constants/ui'
import { useApprovalConfirmedStore } from '@hooks/useApprovalConfirmedStore.web'

const mocks = vi.hoisted(() => {
    class SecurityError extends Error {
        constructor(message = 'bad rp id') {
            super(message)
            this.name = 'SecurityError'
        }
    }
    return {
        SecurityError,
        useDappRequest: vi.fn(),
        createCredential: vi.fn(),
        assertCredential: vi.fn(),
        deserializeCreateOptions: vi.fn(),
        deserializeGetOptions: vi.fn(),
        createKeystoreSigner: vi.fn(),
        getKeystore: vi.fn(),
        getKeystoreStore: vi.fn(),
        getPendingApproval: vi.fn(),
        resolvePasskey: vi.fn(),
        rejectPasskey: vi.fn(),
        requireVaultPassword: vi.fn(),
        useApprovalArming: vi.fn(),
    }
})

vi.mock('@hooks/useApprovalArming.web', () => ({
    useApprovalArming: mocks.useApprovalArming,
}))

vi.mock('../../../hooks/useDappRequest.web', () => ({
    useDappRequest: mocks.useDappRequest,
}))

vi.mock('@perawallet/wallet-core-passkeys', () => ({
    createCredential: mocks.createCredential,
    assertCredential: mocks.assertCredential,
    deserializeCreateOptions: mocks.deserializeCreateOptions,
    deserializeGetOptions: mocks.deserializeGetOptions,
    SecurityError: mocks.SecurityError,
}))

vi.mock('@perawallet/wallet-extension-vault-chrome', () => ({
    createKeystoreSigner: mocks.createKeystoreSigner,
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getKeystore: mocks.getKeystore,
    getKeystoreStore: mocks.getKeystoreStore,
}))

vi.mock('@perawallet/wallet-core-browser-runtime', () => ({
    getPendingApproval: mocks.getPendingApproval,
    resolvePasskey: mocks.resolvePasskey,
    rejectPasskey: mocks.rejectPasskey,
}))

const requestBottomSheet = vi.hoisted(() => vi.fn())
vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheet: () => ({ request: requestBottomSheet }),
}))

vi.mock('@modules/vault', () => ({
    useRequireVaultPassword: () => ({
        requireVaultPassword: mocks.requireVaultPassword,
    }),
}))

vi.mock('@hooks/useLanguage')

import { usePasskeyApproval } from '../usePasskeyApproval.web'

const CREATE_APPROVAL = {
    kind: 'passkey-create' as const,
    requestId: 'pk1',
    origin: 'https://webauthn.io',
    rpId: 'webauthn.io',
    userName: 'alice@example.com',
    options: { rp: { id: 'webauthn.io' } },
}

const GET_APPROVAL = {
    kind: 'passkey-get' as const,
    requestId: 'pk2',
    origin: 'https://webauthn.io',
    rpId: 'webauthn.io',
    options: { rpId: 'webauthn.io' },
}

const FAKE_KEYSTORE = {
    generate: vi.fn(),
    deriveDomainKey: vi.fn(),
    sign: vi.fn(),
}
const FAKE_STORE = { state: { keys: [] } }
const FAKE_SIGNER = { fake: 'signer' }
const DESERIALIZED_CREATE = { rp: { id: 'webauthn.io' }, deserialized: true }
const DESERIALIZED_GET = { rpId: 'webauthn.io', deserialized: true }
const SERIALIZED_CREDENTIAL = {
    id: 'cred',
    rawId: 'cred',
    type: 'public-key' as const,
    response: { clientDataJSON: 'CDJ', attestationObject: 'AO' },
}

describe('usePasskeyApproval', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        vi.spyOn(window, 'close').mockImplementation(() => {})
        mocks.useApprovalArming.mockReturnValue(true)
        mocks.getKeystore.mockReturnValue(FAKE_KEYSTORE)
        mocks.getKeystoreStore.mockReturnValue(FAKE_STORE)
        mocks.createKeystoreSigner.mockReturnValue(FAKE_SIGNER)
        mocks.deserializeCreateOptions.mockReturnValue(DESERIALIZED_CREATE)
        mocks.deserializeGetOptions.mockReturnValue(DESERIALIZED_GET)
        mocks.createCredential.mockResolvedValue(SERIALIZED_CREDENTIAL)
        mocks.assertCredential.mockResolvedValue(SERIALIZED_CREDENTIAL)
        mocks.getPendingApproval.mockResolvedValue(CREATE_APPROVAL)
        mocks.resolvePasskey.mockResolvedValue(undefined)
        mocks.rejectPasskey.mockResolvedValue(undefined)
    })

    afterEach(() => {
        vi.useRealTimers()
        useApprovalConfirmedStore.getState().resetState()
    })

    it('approve() shows the confirmed state after resolving and closes only after the delay', async () => {
        mocks.useDappRequest.mockReturnValue({
            requestId: 'pk1',
            approval: CREATE_APPROVAL,
            isLoading: false,
        })
        vi.useFakeTimers()
        const { result } = renderHook(() => usePasskeyApproval())
        let approving: Promise<void> = Promise.resolve()

        await act(async () => {
            approving = result.current.approve()
            await vi.advanceTimersByTimeAsync(0)
        })

        expect(mocks.resolvePasskey).toHaveBeenCalledWith(
            'pk1',
            SERIALIZED_CREDENTIAL,
        )
        expect(result.current.isConfirmed).toBe(true)
        expect(result.current.isBusy).toBe(false)
        expect(window.close).not.toHaveBeenCalled()

        await act(async () => {
            await vi.advanceTimersByTimeAsync(APPROVAL_SUCCESS_CLOSE_DELAY_MS)
            await approving
        })
        expect(window.close).toHaveBeenCalledTimes(1)
    })

    it('approve() does nothing once the approval is confirmed', async () => {
        mocks.useDappRequest.mockReturnValue({
            requestId: 'pk1',
            approval: CREATE_APPROVAL,
            isLoading: false,
        })
        act(() => useApprovalConfirmedStore.getState().setConfirmed())
        const { result } = renderHook(() => usePasskeyApproval())

        await act(async () => result.current.approve())

        expect(mocks.createCredential).not.toHaveBeenCalled()
        expect(mocks.resolvePasskey).not.toHaveBeenCalled()
    })

    it('exposes rpId, userName and origin from the pending passkey-create approval', () => {
        mocks.useDappRequest.mockReturnValue({
            requestId: 'pk1',
            approval: CREATE_APPROVAL,
            isLoading: false,
        })
        const { result } = renderHook(() => usePasskeyApproval())
        expect(result.current.rpId).toBe('webauthn.io')
        expect(result.current.userName).toBe('alice@example.com')
        expect(result.current.origin).toBe('https://webauthn.io')
        expect(result.current.isCreate).toBe(true)
    })

    it('cleans a page-asserted rpId and userName of bidi controls before display', () => {
        mocks.useDappRequest.mockReturnValue({
            requestId: 'pk1',
            approval: {
                ...CREATE_APPROVAL,
                rpId: 'webauthn\u202E.io',
                userName: '\u2066alice@example.com\u2069',
            },
            isLoading: false,
        })
        const { result } = renderHook(() => usePasskeyApproval())
        expect(result.current.rpId).toBe('webauthn.io')
        expect(result.current.userName).toBe('alice@example.com')
    })

    it('approve() on a passkey-create approval deserializes options, builds the signer from the unlocked keystore, runs createCredential with the browser-stamped origin, and resolves', async () => {
        mocks.useDappRequest.mockReturnValue({
            requestId: 'pk1',
            approval: CREATE_APPROVAL,
            isLoading: false,
        })
        const { result } = renderHook(() => usePasskeyApproval())
        await act(async () => result.current.approve())

        expect(mocks.deserializeCreateOptions).toHaveBeenCalledWith(
            CREATE_APPROVAL.options,
        )
        expect(mocks.getKeystoreStore).toHaveBeenCalledTimes(1)
        // Engine first, reactive store second: the engine mints and signs,
        // the store is where the derived public key is read back from.
        expect(mocks.createKeystoreSigner).toHaveBeenCalledWith(
            FAKE_KEYSTORE,
            FAKE_STORE,
            getPasskeyAnchorSeedIds,
        )
        expect(mocks.createCredential).toHaveBeenCalledWith(
            DESERIALIZED_CREATE,
            FAKE_SIGNER,
            expect.objectContaining({
                origin: 'https://webauthn.io',
                userVerified: false,
            }),
        )
        expect(mocks.assertCredential).not.toHaveBeenCalled()
        expect(mocks.resolvePasskey).toHaveBeenCalledWith(
            'pk1',
            SERIALIZED_CREDENTIAL,
        )
        expect(mocks.rejectPasskey).not.toHaveBeenCalled()
        expect(window.close).toHaveBeenCalledTimes(1)
    })

    it('approve() on a passkey-get approval runs assertCredential instead of createCredential', async () => {
        mocks.useDappRequest.mockReturnValue({
            requestId: 'pk2',
            approval: GET_APPROVAL,
            isLoading: false,
        })
        const { result } = renderHook(() => usePasskeyApproval())
        await act(async () => result.current.approve())

        expect(mocks.deserializeGetOptions).toHaveBeenCalledWith(
            GET_APPROVAL.options,
        )
        expect(mocks.assertCredential).toHaveBeenCalledWith(
            DESERIALIZED_GET,
            FAKE_SIGNER,
            expect.objectContaining({
                origin: 'https://webauthn.io',
                userVerified: false,
            }),
        )
        expect(mocks.createCredential).not.toHaveBeenCalled()
        expect(mocks.resolvePasskey).toHaveBeenCalledWith(
            'pk2',
            SERIALIZED_CREDENTIAL,
        )
    })

    it('decline() rejects with "declined" and never calls the authenticator', async () => {
        mocks.useDappRequest.mockReturnValue({
            requestId: 'pk1',
            approval: CREATE_APPROVAL,
            isLoading: false,
        })
        const { result } = renderHook(() => usePasskeyApproval())
        await act(async () => result.current.decline())

        expect(mocks.rejectPasskey).toHaveBeenCalledWith('pk1', 'declined')
        expect(mocks.createCredential).not.toHaveBeenCalled()
        expect(mocks.resolvePasskey).not.toHaveBeenCalled()
        expect(window.close).toHaveBeenCalledTimes(1)
    })

    it('an authenticator error rejects with the error name and never leaves the request unsettled', async () => {
        mocks.useDappRequest.mockReturnValue({
            requestId: 'pk1',
            approval: CREATE_APPROVAL,
            isLoading: false,
        })
        mocks.createCredential.mockRejectedValueOnce(new mocks.SecurityError())
        const { result } = renderHook(() => usePasskeyApproval())
        await act(async () => result.current.approve())

        expect(mocks.rejectPasskey).toHaveBeenCalledWith('pk1', 'SecurityError')
        expect(mocks.resolvePasskey).not.toHaveBeenCalled()
        expect(result.current.error).toBeTruthy()
        expect(result.current.canApprove).toBe(false)
    })

    it.each([
        ['is gone', () => Promise.resolve(null)],
        ['cannot be checked', () => Promise.reject(new Error('no worker'))],
    ])(
        'approve() creates nothing when the request %s',
        async (_, pendingApproval) => {
            mocks.useDappRequest.mockReturnValue({
                requestId: 'pk1',
                approval: CREATE_APPROVAL,
                isLoading: false,
            })
            mocks.getPendingApproval.mockImplementation(pendingApproval)
            const { result } = renderHook(() => usePasskeyApproval())

            await act(async () => result.current.approve())

            expect(mocks.createCredential).not.toHaveBeenCalled()
            expect(mocks.resolvePasskey).not.toHaveBeenCalled()
            expect(result.current.error).toBeTruthy()
            expect(result.current.isBusy).toBe(false)
            expect(window.close).not.toHaveBeenCalled()
        },
    )

    it('closes on decline even when the refusal cannot be delivered', async () => {
        mocks.useDappRequest.mockReturnValue({
            requestId: 'pk1',
            approval: CREATE_APPROVAL,
            isLoading: false,
        })
        mocks.rejectPasskey.mockRejectedValue(new Error('unknown request'))
        const { result } = renderHook(() => usePasskeyApproval())

        await act(async () => result.current.decline())

        expect(window.close).toHaveBeenCalledTimes(1)
    })

    it('shows the error when neither the credential nor the refusal can be delivered', async () => {
        mocks.useDappRequest.mockReturnValue({
            requestId: 'pk1',
            approval: CREATE_APPROVAL,
            isLoading: false,
        })
        mocks.resolvePasskey.mockRejectedValue(new Error('unknown request'))
        mocks.rejectPasskey.mockRejectedValue(new Error('unknown request'))
        const { result } = renderHook(() => usePasskeyApproval())

        await act(async () => result.current.approve())

        expect(result.current.error).toBeTruthy()
        expect(result.current.canApprove).toBe(false)
    })

    it('approve() is a no-op while the approval has not loaded yet', async () => {
        mocks.useDappRequest.mockReturnValue({
            requestId: null,
            approval: null,
            isLoading: true,
        })
        const { result } = renderHook(() => usePasskeyApproval())
        await act(async () => result.current.approve())

        expect(mocks.createCredential).not.toHaveBeenCalled()
        expect(mocks.resolvePasskey).not.toHaveBeenCalled()
        expect(mocks.rejectPasskey).not.toHaveBeenCalled()
    })

    // A button press is user PRESENCE. When the RP demands user verification
    // we must actually check a factor before setting the UV bit — mobile gets
    // that from the OS credential-provider ceremony; the extension asks.
    describe('before the window is armed', () => {
        beforeEach(() => {
            mocks.useApprovalArming.mockReturnValue(false)
            mocks.useDappRequest.mockReturnValue({
                requestId: 'pk1',
                approval: CREATE_APPROVAL,
                isLoading: false,
            })
        })

        it('reports that approving is not possible yet', () => {
            const { result } = renderHook(() => usePasskeyApproval())

            expect(result.current.canApprove).toBe(false)
        })

        it('approve() runs no ceremony', async () => {
            const { result } = renderHook(() => usePasskeyApproval())

            await act(async () => {
                await result.current.approve()
            })

            expect(mocks.createCredential).not.toHaveBeenCalled()
            expect(mocks.resolvePasskey).not.toHaveBeenCalled()
        })

        it('decline() still works', async () => {
            const { result } = renderHook(() => usePasskeyApproval())

            await act(async () => {
                await result.current.decline()
            })

            expect(mocks.rejectPasskey).toHaveBeenCalledWith('pk1', 'declined')
        })
    })

    it('can approve once armed', () => {
        mocks.useDappRequest.mockReturnValue({
            requestId: 'pk1',
            approval: CREATE_APPROVAL,
            isLoading: false,
        })

        const { result } = renderHook(() => usePasskeyApproval())

        expect(result.current.canApprove).toBe(true)
    })

    describe('when the relying party requires user verification', () => {
        beforeEach(() => {
            mocks.useDappRequest.mockReturnValue({
                requestId: 'pk2',
                approval: GET_APPROVAL,
                isLoading: false,
            })
            mocks.deserializeGetOptions.mockReturnValue({
                ...DESERIALIZED_GET,
                userVerification: 'required',
            })
        })

        it('re-authenticates and reports the ceremony as verified', async () => {
            mocks.requireVaultPassword.mockResolvedValue(true)
            const { result } = renderHook(() => usePasskeyApproval())

            await act(async () => result.current.approve())

            expect(mocks.requireVaultPassword).toHaveBeenCalled()
            expect(mocks.assertCredential).toHaveBeenCalledWith(
                expect.anything(),
                FAKE_SIGNER,
                expect.objectContaining({
                    origin: 'https://webauthn.io',
                    userVerified: true,
                }),
            )
        })

        // Falling through with UV off would hand the RP an assertion it
        // explicitly said it would not accept, so this declines outright.
        it('declines the ceremony when re-authentication is dismissed', async () => {
            mocks.requireVaultPassword.mockResolvedValue(false)
            const { result } = renderHook(() => usePasskeyApproval())

            await act(async () => result.current.approve())

            expect(mocks.assertCredential).not.toHaveBeenCalled()
            expect(mocks.resolvePasskey).not.toHaveBeenCalled()
            expect(mocks.rejectPasskey).toHaveBeenCalledWith(
                'pk2',
                'NotAllowedError',
            )
        })

        it('closes after a dismissed re-authentication even when the refusal cannot be delivered', async () => {
            mocks.requireVaultPassword.mockResolvedValue(false)
            mocks.rejectPasskey.mockRejectedValue(new Error('unknown request'))
            const { result } = renderHook(() => usePasskeyApproval())

            await act(async () => result.current.approve())

            expect(window.close).toHaveBeenCalledTimes(1)
        })
    })

    // 'preferred' is the RP stating it will accept an unverified assertion, so
    // prompting on every sign-in would be friction it never asked for.
    it.each(['preferred', 'discouraged', undefined])(
        'does not re-authenticate when userVerification is %s',
        async requirement => {
            mocks.useDappRequest.mockReturnValue({
                requestId: 'pk2',
                approval: GET_APPROVAL,
                isLoading: false,
            })
            mocks.deserializeGetOptions.mockReturnValue({
                ...DESERIALIZED_GET,
                userVerification: requirement,
            })
            const { result } = renderHook(() => usePasskeyApproval())

            await act(async () => result.current.approve())

            expect(mocks.requireVaultPassword).not.toHaveBeenCalled()
            expect(mocks.assertCredential).toHaveBeenCalledWith(
                expect.anything(),
                FAKE_SIGNER,
                expect.objectContaining({
                    origin: 'https://webauthn.io',
                    userVerified: false,
                }),
            )
        },
    )

    // The core asks only for a discoverable request with several stored
    // credentials; this hook's job is to turn that question into a sheet and
    // the answer back into a keyId.
    describe('the discoverable-credential picker it hands the core', () => {
        const runSelector = async (
            sheetResult: string | undefined,
        ): Promise<string | null> => {
            mocks.useDappRequest.mockReturnValue({
                requestId: 'pk2',
                approval: GET_APPROVAL,
                isLoading: false,
            })
            requestBottomSheet.mockResolvedValue(sheetResult)
            const { result } = renderHook(() => usePasskeyApproval())
            await act(async () => result.current.approve())

            const context = mocks.assertCredential.mock.calls[0][2] as {
                selectCredential: (choices: unknown[]) => Promise<string | null>
            }
            return context.selectCredential([
                { keyId: 'key-a', userName: 'a@example.com' },
                { keyId: 'key-b', userName: 'b@example.com' },
            ])
        }

        it('returns the chosen keyId', async () => {
            expect(await runSelector('key-b')).toBe('key-b')
        })

        // Dismissing must read as a decline. `undefined` reaching the core
        // unchanged would be falsy but not `null`, and the core only treats
        // an explicit `null` as "the user said no".
        it('maps a dismissed sheet to null', async () => {
            expect(await runSelector(undefined)).toBeNull()
        })

        it('signs with nothing when the request went away while choosing', async () => {
            mocks.getPendingApproval
                .mockResolvedValueOnce(GET_APPROVAL)
                .mockResolvedValue(null)

            expect(await runSelector('key-b')).toBeNull()
        })
    })
})
