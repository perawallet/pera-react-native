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
import { logger } from '@perawallet/wallet-core-shared'

const mocks = vi.hoisted(() => {
    class MockInvalidPasswordError extends Error {
        constructor() {
            super('Invalid password.')
            this.name = 'InvalidPasswordError'
        }
    }
    class MockPasskeyPrfUnsupportedError extends Error {
        constructor() {
            super('PRF extension not supported.')
            this.name = 'PasskeyPrfUnsupportedError'
        }
    }
    class MockVaultReauthRequiredError extends Error {
        constructor() {
            super('A password must be proven again.')
            this.name = 'VaultReauthRequiredError'
        }
    }
    class MockVaultLockedError extends Error {
        constructor() {
            super('Vault is locked.')
            this.name = 'VaultLockedError'
        }
    }
    class MockVaultLockedOutError extends Error {
        constructor() {
            super('Vault unlock is temporarily locked out')
            this.name = 'VaultLockedOutError'
        }
    }
    return {
        enablePasskeyUnlockWithSession: vi.fn(),
        enablePasskeyUnlock: vi.fn(),
        requireVaultPassword: vi.fn(),
        successToast: vi.fn(),
        errorToast: vi.fn(),
        MockInvalidPasswordError,
        MockPasskeyPrfUnsupportedError,
        MockVaultReauthRequiredError,
        MockVaultLockedError,
        MockVaultLockedOutError,
    }
})

vi.mock('@perawallet/wallet-extension-vault-chrome', () => ({
    enablePasskeyUnlockWithSession: mocks.enablePasskeyUnlockWithSession,
    enablePasskeyUnlock: mocks.enablePasskeyUnlock,
    InvalidPasswordError: mocks.MockInvalidPasswordError,
    PasskeyPrfUnsupportedError: mocks.MockPasskeyPrfUnsupportedError,
    VaultReauthRequiredError: mocks.MockVaultReauthRequiredError,
    VaultLockedError: mocks.MockVaultLockedError,
    VaultLockedOutError: mocks.MockVaultLockedOutError,
}))
vi.mock('@hooks/useLanguage')
vi.mock('@hooks/useToast', () => ({
    useToast: () => ({
        successToast: mocks.successToast,
        errorToast: mocks.errorToast,
    }),
}))
vi.mock('../../../hooks/useRequireVaultPassword', () => ({
    useRequireVaultPassword: () => ({
        requireVaultPassword: mocks.requireVaultPassword,
    }),
}))

import {
    toPasskeySetupFailure,
    usePasskeyUnlockSetup,
    type UsePasskeyUnlockSetupParams,
} from '../usePasskeyUnlockSetup.web'

const renderSetup = (params: Partial<UsePasskeyUnlockSetupParams> = {}) =>
    renderHook(() => usePasskeyUnlockSetup({ ...params }))

describe('toPasskeySetupFailure', () => {
    it.each([
        [new DOMException('closed', 'NotAllowedError'), 'not-saved'],
        [new DOMException('no resident key', 'NotSupportedError'), 'not-saved'],
        [new DOMException('no uv', 'ConstraintError'), 'not-saved'],
        [new mocks.MockPasskeyPrfUnsupportedError(), 'prf-unsupported'],
        [new DOMException('excluded', 'InvalidStateError'), 'unexpected'],
        [new DOMException('origin', 'SecurityError'), 'unexpected'],
        [new Error('storage write failed'), 'unexpected'],
        ['not even an error', 'unexpected'],
    ])('maps %s to %s', (error, expected) => {
        expect(toPasskeySetupFailure(error)).toBe(expected)
    })
})

describe('usePasskeyUnlockSetup', () => {
    let warn: ReturnType<typeof vi.spyOn>
    let error: ReturnType<typeof vi.spyOn>

    beforeEach(() => {
        mocks.enablePasskeyUnlockWithSession.mockResolvedValue(undefined)
        mocks.enablePasskeyUnlock.mockResolvedValue(undefined)
        mocks.requireVaultPassword.mockResolvedValue(true)
        warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
        error = vi.spyOn(logger, 'error').mockImplementation(() => {})
    })

    afterEach(() => {
        warn.mockRestore()
        error.mockRestore()
    })

    describe('enableWithSession', () => {
        it('is pending while the ceremony runs and refuses a second call', async () => {
            let resolve: () => void = () => {}
            mocks.enablePasskeyUnlockWithSession.mockReturnValueOnce(
                new Promise<void>(r => {
                    resolve = r
                }),
            )
            const { result } = renderSetup()

            let first: Promise<void> = Promise.resolve()
            act(() => {
                first = result.current.enableWithSession()
            })
            expect(result.current.status).toBe('pending')
            await act(() => result.current.enableWithSession())
            expect(mocks.enablePasskeyUnlockWithSession).toHaveBeenCalledTimes(
                1,
            )

            resolve()
            await act(() => first)
            expect(result.current.status).toBe('enabled')
        })

        it('reaches enabled and calls onEnabled when the blob is written', async () => {
            const onEnabled = vi.fn()
            const { result } = renderSetup({ onEnabled })

            await act(() => result.current.enableWithSession())

            expect(result.current.status).toBe('enabled')
            expect(onEnabled).toHaveBeenCalledTimes(1)
        })

        it('lands in not-saved on NotAllowedError, never enabled, and logs name and message at warn', async () => {
            mocks.enablePasskeyUnlockWithSession.mockRejectedValueOnce(
                new DOMException('closed', 'NotAllowedError'),
            )
            const onEnabled = vi.fn()
            const { result } = renderSetup({ onEnabled })

            await act(() => result.current.enableWithSession())

            expect(result.current.status).toBe('not-saved')
            expect(onEnabled).not.toHaveBeenCalled()
            expect(warn).toHaveBeenCalledWith(
                expect.any(String),
                expect.objectContaining({
                    name: 'NotAllowedError',
                    message: 'closed',
                    status: 'not-saved',
                }),
            )
        })

        it('lands in prf-unsupported on PasskeyPrfUnsupportedError', async () => {
            mocks.enablePasskeyUnlockWithSession.mockRejectedValueOnce(
                new mocks.MockPasskeyPrfUnsupportedError(),
            )
            const { result } = renderSetup()

            await act(() => result.current.enableWithSession())

            expect(result.current.status).toBe('prf-unsupported')
        })

        it('lands in unexpected on anything else and also logs the error object at error level', async () => {
            mocks.enablePasskeyUnlockWithSession.mockRejectedValueOnce(
                new Error('boom'),
            )
            const { result } = renderSetup()

            await act(() => result.current.enableWithSession())

            expect(result.current.status).toBe('unexpected')
            expect(error).toHaveBeenCalled()
        })

        it('re-asks for the password when the window lapsed, then retries', async () => {
            mocks.enablePasskeyUnlockWithSession.mockRejectedValueOnce(
                new mocks.MockVaultReauthRequiredError(),
            )
            const { result } = renderSetup()

            await act(() => result.current.enableWithSession())

            expect(mocks.requireVaultPassword).toHaveBeenCalledWith(
                'vault.passkey_setup.reauth_description',
            )
            expect(mocks.enablePasskeyUnlockWithSession).toHaveBeenCalledTimes(
                2,
            )
            expect(result.current.status).toBe('enabled')
        })

        it('returns to idle, with no failure event, when the password sheet is dismissed', async () => {
            mocks.enablePasskeyUnlockWithSession.mockRejectedValueOnce(
                new mocks.MockVaultReauthRequiredError(),
            )
            mocks.requireVaultPassword.mockResolvedValueOnce(false)
            const { result } = renderSetup()

            await act(() => result.current.enableWithSession())

            expect(mocks.enablePasskeyUnlockWithSession).toHaveBeenCalledTimes(
                1,
            )
            expect(result.current.status).toBe('idle')
        })

        it('reports the outcome in place, with no toast, when the surface stays open', async () => {
            mocks.enablePasskeyUnlockWithSession.mockRejectedValueOnce(
                new mocks.MockVaultReauthRequiredError(),
            )
            const { result } = renderSetup()

            await act(() => result.current.enableWithSession())

            expect(result.current.status).toBe('enabled')
            expect(mocks.successToast).not.toHaveBeenCalled()
        })

        describe('when the surface closes itself for the password sheet', () => {
            beforeEach(() => {
                mocks.enablePasskeyUnlockWithSession.mockRejectedValueOnce(
                    new mocks.MockVaultReauthRequiredError(),
                )
            })

            it('closes the surface before asking for the password, then retries', async () => {
                const order: string[] = []
                const onBeforeReauth = vi.fn(() => {
                    order.push('close')
                })
                mocks.requireVaultPassword.mockImplementationOnce(async () => {
                    order.push('password')
                    return true
                })
                const { result } = renderSetup({ onBeforeReauth })

                await act(() => result.current.enableWithSession())

                expect(order).toEqual(['close', 'password'])
                expect(
                    mocks.enablePasskeyUnlockWithSession,
                ).toHaveBeenCalledTimes(2)
            })

            it('reports success in a toast', async () => {
                const { result } = renderSetup({ onBeforeReauth: vi.fn() })

                await act(() => result.current.enableWithSession())

                expect(mocks.successToast).toHaveBeenCalledWith(
                    'vault.passkey_setup.success_title',
                    'vault.passkey_setup.success_body',
                )
            })

            it('reports a failed retry in a toast with its hint', async () => {
                mocks.enablePasskeyUnlockWithSession.mockRejectedValueOnce(
                    new DOMException('closed', 'NotAllowedError'),
                )
                const { result } = renderSetup({ onBeforeReauth: vi.fn() })

                await act(() => result.current.enableWithSession())

                expect(mocks.errorToast).toHaveBeenCalledWith(
                    'vault.passkey_setup.error_not_saved',
                    'vault.passkey_setup.hint_not_saved_body',
                )
            })

            it('shows no toast when the password sheet is dismissed', async () => {
                mocks.requireVaultPassword.mockResolvedValueOnce(false)
                const { result } = renderSetup({ onBeforeReauth: vi.fn() })

                await act(() => result.current.enableWithSession())

                expect(mocks.successToast).not.toHaveBeenCalled()
            })
        })

        it('returns to idle without a sheet when the vault is locked', async () => {
            mocks.enablePasskeyUnlockWithSession.mockRejectedValueOnce(
                new mocks.MockVaultLockedError(),
            )
            const { result } = renderSetup()

            await act(() => result.current.enableWithSession())

            expect(result.current.status).toBe('idle')
            expect(mocks.requireVaultPassword).not.toHaveBeenCalled()
        })

        it('retries from a failure state', async () => {
            mocks.enablePasskeyUnlockWithSession.mockRejectedValueOnce(
                new DOMException('closed', 'NotAllowedError'),
            )
            const { result } = renderSetup()

            await act(() => result.current.enableWithSession())
            expect(result.current.status).toBe('not-saved')

            await act(() => result.current.enableWithSession())
            expect(result.current.status).toBe('enabled')
        })
    })

    describe('enableWithPassword', () => {
        it('passes the password to the keystore and reaches enabled', async () => {
            const { result } = renderSetup({})

            await act(() => result.current.enableWithPassword('pw'))

            expect(mocks.enablePasskeyUnlock).toHaveBeenCalledWith('pw')
            expect(result.current.status).toBe('enabled')
        })

        it('rethrows InvalidPasswordError and returns to idle without a failure event', async () => {
            mocks.enablePasskeyUnlock.mockRejectedValueOnce(
                new mocks.MockInvalidPasswordError(),
            )
            const { result } = renderSetup({})

            await expect(
                act(() => result.current.enableWithPassword('x')),
            ).rejects.toBeInstanceOf(mocks.MockInvalidPasswordError)

            expect(result.current.status).toBe('idle')
        })

        it('maps NotAllowedError to not-saved like the session path', async () => {
            mocks.enablePasskeyUnlock.mockRejectedValueOnce(
                new DOMException('closed', 'NotAllowedError'),
            )
            const { result } = renderSetup({})

            await act(() => result.current.enableWithPassword('pw'))

            expect(result.current.status).toBe('not-saved')
        })

        it('rethrows a lockout and returns to idle without a failure event', async () => {
            mocks.enablePasskeyUnlock.mockRejectedValueOnce(
                new mocks.MockVaultLockedOutError(),
            )
            const { result } = renderSetup({})

            await expect(
                act(() => result.current.enableWithPassword('pw')),
            ).rejects.toBeInstanceOf(mocks.MockVaultLockedOutError)

            expect(result.current.status).toBe('idle')
            expect(warn).not.toHaveBeenCalled()
        })
    })
})
