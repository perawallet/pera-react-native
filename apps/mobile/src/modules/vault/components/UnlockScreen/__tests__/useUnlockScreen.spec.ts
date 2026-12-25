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

const mocks = vi.hoisted(() => ({
    unlockVault: vi.fn(),
    sealLegacyKvRecords: vi.fn(),
    resealLegacyMaterial: vi.fn(),
    discardLegacyKey: vi.fn(),
    unlockWithPasskey: vi.fn(),
    isPasskeyUnlockSupported: vi.fn().mockResolvedValue(false),
    isPasskeyUnlockEnabled: vi.fn().mockResolvedValue(false),
    getLockoutRemainingSeconds: vi.fn().mockResolvedValue(0),
}))

vi.mock('@perawallet/wallet-extension-vault-chrome', () => ({
    unlockVault: mocks.unlockVault,
    unlockWithPasskey: mocks.unlockWithPasskey,
    isPasskeyUnlockSupported: mocks.isPasskeyUnlockSupported,
    isPasskeyUnlockEnabled: mocks.isPasskeyUnlockEnabled,
    getLockoutRemainingSeconds: mocks.getLockoutRemainingSeconds,
    InvalidPasswordError: class InvalidPasswordError extends Error {
        constructor(message: string) {
            super(message)
            this.name = 'InvalidPasswordError'
        }
    },
    VaultCorruptedError: class VaultCorruptedError extends Error {
        constructor() {
            super('Vault data is corrupted or has an unsupported format.')
            this.name = 'VaultCorruptedError'
        }
    },
    PasskeyUnlockError: class PasskeyUnlockError extends Error {
        constructor() {
            super('Passkey unlock failed: authentication tag mismatch.')
            this.name = 'PasskeyUnlockError'
        }
    },
    VaultLockedOutError: class VaultLockedOutError extends Error {
        constructor(readonly remainingSeconds: number) {
            super('Vault unlock is temporarily locked out')
            this.name = 'VaultLockedOutError'
        }
    },
}))

vi.mock('@perawallet/wallet-extension-platform-chrome', () => ({
    sealLegacyKvRecords: mocks.sealLegacyKvRecords,
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    resealLegacyMaterial: mocks.resealLegacyMaterial,
    discardLegacyKey: mocks.discardLegacyKey,
}))

import { useUnlockScreen } from '../useUnlockScreen.web'

describe('useUnlockScreen', () => {
    beforeEach(() => {
        mocks.unlockVault.mockResolvedValue(undefined)
        mocks.getLockoutRemainingSeconds.mockResolvedValue(0)
        // clearAllMocks (vitest.setup.ts) clears calls, NOT implementations —
        // without these, a `true` from the canUsePasskey tests leaks forward
        // and the auto-launch effect fires in unrelated tests.
        mocks.isPasskeyUnlockSupported.mockResolvedValue(false)
        mocks.isPasskeyUnlockEnabled.mockResolvedValue(false)
        mocks.unlockWithPasskey.mockResolvedValue(undefined)
    })

    it('sets hasError and clears password on wrong password', async () => {
        const { InvalidPasswordError } =
            await import('@perawallet/wallet-extension-vault-chrome')
        mocks.unlockVault.mockRejectedValue(
            new InvalidPasswordError('wrong password'),
        )
        const { result } = renderHook(() => useUnlockScreen())
        act(() => result.current.setPassword('wrongpass'))
        await act(() => result.current.handleUnlock())
        expect(result.current.hasError).toBe(true)
        expect(result.current.password).toBe('')
    })

    it('hands both unlock paths the same legacy migrations', async () => {
        const { result } = renderHook(() => useUnlockScreen())
        act(() => result.current.setPassword('correctpassword'))
        await act(() => result.current.handleUnlock())
        await act(() => result.current.handlePasskeyUnlock())

        const expected = {
            migrateLegacyRecords: mocks.sealLegacyKvRecords,
            resealLegacyKeystore: mocks.resealLegacyMaterial,
            discardLegacyKeystoreKey: mocks.discardLegacyKey,
        }
        expect(mocks.unlockVault).toHaveBeenCalledWith(
            'correctpassword',
            expected,
        )
        expect(mocks.unlockWithPasskey).toHaveBeenCalledWith(expected)
    })

    it('clears password without error on successful unlock', async () => {
        const { result } = renderHook(() => useUnlockScreen())
        act(() => result.current.setPassword('correctpassword'))
        await act(() => result.current.handleUnlock())
        expect(result.current.hasError).toBe(false)
        expect(result.current.password).toBe('')
    })

    it('shows a general error, not a wrong password, when unlocking fails unexpectedly', async () => {
        mocks.unlockVault.mockRejectedValueOnce(new Error('storage failure'))
        const { result } = renderHook(() => useUnlockScreen())
        act(() => result.current.setPassword('somepassword'))
        await act(() => result.current.handleUnlock())
        expect(result.current.hasUnexpectedError).toBe(true)
        expect(result.current.hasError).toBe(false)
        expect(result.current.isSubmitting).toBe(false)

        await act(() => result.current.handleUnlock())
        expect(result.current.hasUnexpectedError).toBe(false)
    })

    it('does nothing when password is empty', async () => {
        const { result } = renderHook(() => useUnlockScreen())
        await act(() => result.current.handleUnlock())
        expect(mocks.unlockVault).not.toHaveBeenCalled()
    })

    it('sets hasCorruptedVaultError and does not rethrow on VaultCorruptedError', async () => {
        const { VaultCorruptedError } =
            await import('@perawallet/wallet-extension-vault-chrome')
        mocks.unlockVault.mockRejectedValue(new VaultCorruptedError())
        const { result } = renderHook(() => useUnlockScreen())
        act(() => result.current.setPassword('anypassword'))
        await act(() => result.current.handleUnlock())
        expect(result.current.hasCorruptedVaultError).toBe(true)
        expect(result.current.hasError).toBe(false)
    })

    describe('passkey unlock', () => {
        it('canUsePasskey is false when both supported and enabled return false', async () => {
            mocks.isPasskeyUnlockSupported.mockResolvedValue(false)
            mocks.isPasskeyUnlockEnabled.mockResolvedValue(false)
            const { result } = renderHook(() => useUnlockScreen())
            // Wait for the effect to resolve.
            await act(async () => {})
            expect(result.current.canUsePasskey).toBe(false)
        })

        it('canUsePasskey is false when supported but not enabled', async () => {
            mocks.isPasskeyUnlockSupported.mockResolvedValue(true)
            mocks.isPasskeyUnlockEnabled.mockResolvedValue(false)
            const { result } = renderHook(() => useUnlockScreen())
            await act(async () => {})
            expect(result.current.canUsePasskey).toBe(false)
        })

        it('canUsePasskey is true when both supported and enabled', async () => {
            mocks.isPasskeyUnlockSupported.mockResolvedValue(true)
            mocks.isPasskeyUnlockEnabled.mockResolvedValue(true)
            const { result } = renderHook(() => useUnlockScreen())
            await act(async () => {})
            expect(result.current.canUsePasskey).toBe(true)
        })

        it('handlePasskeyUnlock calls unlockWithPasskey and clears error state on success', async () => {
            mocks.unlockWithPasskey.mockResolvedValue(undefined)
            const { result } = renderHook(() => useUnlockScreen())
            await act(() => result.current.handlePasskeyUnlock())
            expect(mocks.unlockWithPasskey).toHaveBeenCalledOnce()
            expect(result.current.hasError).toBe(false)
            expect(result.current.hasPasskeyError).toBe(false)
        })

        it('handlePasskeyUnlock sets hasPasskeyError (not hasError) on PasskeyUnlockError', async () => {
            const { PasskeyUnlockError } =
                await import('@perawallet/wallet-extension-vault-chrome')
            mocks.unlockWithPasskey.mockRejectedValue(new PasskeyUnlockError())
            const { result } = renderHook(() => useUnlockScreen())
            await act(() => result.current.handlePasskeyUnlock())
            expect(result.current.hasPasskeyError).toBe(true)
            expect(result.current.hasError).toBe(false)
        })

        it('handlePasskeyUnlock routes VaultCorruptedError to hasCorruptedVaultError', async () => {
            const { VaultCorruptedError } =
                await import('@perawallet/wallet-extension-vault-chrome')
            mocks.unlockWithPasskey.mockRejectedValue(new VaultCorruptedError())
            const { result } = renderHook(() => useUnlockScreen())
            await act(() => result.current.handlePasskeyUnlock())
            expect(result.current.hasCorruptedVaultError).toBe(true)
            expect(result.current.hasPasskeyError).toBe(false)
            expect(result.current.hasError).toBe(false)
        })

        it('handlePasskeyUnlock treats NotAllowedError as silent no-op', async () => {
            mocks.unlockWithPasskey.mockRejectedValue(
                new DOMException('User cancelled', 'NotAllowedError'),
            )
            const { result } = renderHook(() => useUnlockScreen())
            // Must not throw and must not set any error state.
            await act(() => result.current.handlePasskeyUnlock())
            expect(result.current.hasPasskeyError).toBe(false)
            expect(result.current.hasCorruptedVaultError).toBe(false)
            expect(result.current.hasError).toBe(false)
        })

        it('handlePasskeyUnlock shows the passkey error on an unexpected failure', async () => {
            mocks.unlockWithPasskey.mockRejectedValue(
                new Error('unexpected network error'),
            )
            const { result } = renderHook(() => useUnlockScreen())
            await act(() => result.current.handlePasskeyUnlock())
            expect(result.current.hasPasskeyError).toBe(true)
            expect(result.current.hasError).toBe(false)
        })
    })

    describe('passkey auto-launch', () => {
        // Auto-launch waits on TWO independent async mount probes (the
        // supported/enabled pair and the lockout hydration) plus the effect
        // they unblock. One `act` flush settles a single promise chain; these
        // need the whole cascade, so flush repeatedly.
        const settle = async (): Promise<void> => {
            for (let i = 0; i < 4; i++) {
                await act(async () => {})
            }
        }

        it('launches the passkey challenge once when a passkey is available', async () => {
            mocks.isPasskeyUnlockSupported.mockResolvedValue(true)
            mocks.isPasskeyUnlockEnabled.mockResolvedValue(true)
            renderHook(() => useUnlockScreen())
            await settle()
            expect(mocks.unlockWithPasskey).toHaveBeenCalledOnce()
        })

        it('does not launch when no passkey is enrolled', async () => {
            mocks.isPasskeyUnlockSupported.mockResolvedValue(true)
            mocks.isPasskeyUnlockEnabled.mockResolvedValue(false)
            renderHook(() => useUnlockScreen())
            await settle()
            expect(mocks.unlockWithPasskey).not.toHaveBeenCalled()
        })

        it('does not launch while locked out', async () => {
            mocks.isPasskeyUnlockSupported.mockResolvedValue(true)
            mocks.isPasskeyUnlockEnabled.mockResolvedValue(true)
            mocks.getLockoutRemainingSeconds.mockResolvedValue(30)
            renderHook(() => useUnlockScreen())
            await settle()
            expect(mocks.unlockWithPasskey).not.toHaveBeenCalled()
        })

        it('does not relaunch on re-render', async () => {
            mocks.isPasskeyUnlockSupported.mockResolvedValue(true)
            mocks.isPasskeyUnlockEnabled.mockResolvedValue(true)
            const { result, rerender } = renderHook(() => useUnlockScreen())
            await settle()
            act(() => result.current.setPassword('typing'))
            rerender()
            await settle()
            expect(mocks.unlockWithPasskey).toHaveBeenCalledOnce()
        })

        it('leaves the retry path available after the user cancels', async () => {
            mocks.isPasskeyUnlockSupported.mockResolvedValue(true)
            mocks.isPasskeyUnlockEnabled.mockResolvedValue(true)
            mocks.unlockWithPasskey.mockRejectedValue(
                new DOMException('User cancelled', 'NotAllowedError'),
            )
            const { result } = renderHook(() => useUnlockScreen())
            await settle()
            expect(mocks.unlockWithPasskey).toHaveBeenCalledOnce()
            expect(result.current.canUsePasskey).toBe(true)
            expect(result.current.hasPasskeyError).toBe(false)
            expect(result.current.isSubmitting).toBe(false)
            expect(result.current.isPasskeyPending).toBe(false)
        })

        // Regression coverage for the isLockoutChecked gate: the mock harness
        // otherwise resolves the lockout probe before the passkey-support
        // probe every time (Promise.all + one await vs. a single .then), so
        // nothing ever exercises the branch where they land in the opposite
        // order — which is the order the real extension can produce, since
        // both probes are independent chrome.storage.local IPCs. Extra
        // microtask hops on the lockout probe force that inversion here.
        const settleLong = async (): Promise<void> => {
            for (let i = 0; i < 10; i++) {
                await act(async () => {})
            }
        }

        it('does not auto-launch on a stale lockoutSeconds read when the lockout probe resolves after the passkey probe', async () => {
            mocks.isPasskeyUnlockSupported.mockResolvedValue(true)
            mocks.isPasskeyUnlockEnabled.mockResolvedValue(true)
            mocks.getLockoutRemainingSeconds.mockImplementation(async () => {
                await Promise.resolve()
                await Promise.resolve()
                await Promise.resolve()
                return 30
            })
            renderHook(() => useUnlockScreen())
            await settleLong()
            expect(mocks.unlockWithPasskey).not.toHaveBeenCalled()
        })

        // Regression coverage for the once-per-DECISION latch: a user who
        // arrives already locked out is declined at mount, and must NOT get
        // an unprompted biometric dialog 30-120 seconds later when the
        // countdown reaches zero. Against the old latch (burned only on a
        // SUCCESSFUL launch), lockoutSeconds is a live effect dependency, so
        // the effect re-evaluates on every countdown tick and fires the
        // moment lockoutSeconds hits 0.
        describe('lockout present at mount', () => {
            beforeEach(() => {
                vi.useFakeTimers()
            })

            afterEach(() => {
                vi.useRealTimers()
            })

            it('does not fire an automatic prompt once a lockout present at mount later expires', async () => {
                mocks.isPasskeyUnlockSupported.mockResolvedValue(true)
                mocks.isPasskeyUnlockEnabled.mockResolvedValue(true)
                mocks.getLockoutRemainingSeconds.mockResolvedValue(2)
                const { result } = renderHook(() => useUnlockScreen())
                await settle()
                expect(result.current.lockoutSeconds).toBe(2)
                expect(mocks.unlockWithPasskey).not.toHaveBeenCalled()

                act(() => vi.advanceTimersByTime(1000))
                act(() => vi.advanceTimersByTime(1000))
                expect(result.current.lockoutSeconds).toBe(0)

                expect(mocks.unlockWithPasskey).not.toHaveBeenCalled()
            })

            it('re-reads the lockout when the countdown reaches zero so the vault clears it', async () => {
                mocks.getLockoutRemainingSeconds
                    .mockResolvedValueOnce(2)
                    .mockResolvedValue(0)
                const { result } = renderHook(() => useUnlockScreen())
                await settle()
                expect(mocks.getLockoutRemainingSeconds).toHaveBeenCalledOnce()

                await act(async () => {
                    await vi.advanceTimersByTimeAsync(2000)
                })

                expect(mocks.getLockoutRemainingSeconds).toHaveBeenCalledTimes(
                    2,
                )
                expect(result.current.lockoutSeconds).toBe(0)
            })

            it('restarts the countdown when the re-read still reports a lockout', async () => {
                mocks.getLockoutRemainingSeconds
                    .mockResolvedValueOnce(1)
                    .mockResolvedValueOnce(5)
                    .mockResolvedValue(0)
                const { result } = renderHook(() => useUnlockScreen())
                await settle()

                await act(async () => {
                    await vi.advanceTimersByTimeAsync(1000)
                })

                expect(result.current.lockoutSeconds).toBe(5)
            })

            it('keeps counting down when the system clock jumps forward', async () => {
                mocks.getLockoutRemainingSeconds.mockResolvedValue(30)
                const { result } = renderHook(() => useUnlockScreen())
                await settle()

                vi.setSystemTime(Date.now() + 60 * 60 * 1000)
                act(() => vi.advanceTimersByTime(1000))

                expect(result.current.lockoutSeconds).toBe(29)
            })
        })

        it('surfaces hasPasskeyError, without rejecting, when the auto-launch itself throws an unexpected error', async () => {
            mocks.isPasskeyUnlockSupported.mockResolvedValue(true)
            mocks.isPasskeyUnlockEnabled.mockResolvedValue(true)
            mocks.unlockWithPasskey.mockRejectedValue(
                new Error(
                    'PRF extension not supported or not returned by the authenticator.',
                ),
            )
            const { result } = renderHook(() => useUnlockScreen())
            await settle()
            expect(mocks.unlockWithPasskey).toHaveBeenCalledOnce()
            expect(result.current.hasPasskeyError).toBe(true)
        })
    })

    describe('lockout', () => {
        beforeEach(() => {
            vi.useFakeTimers()
        })

        afterEach(() => {
            vi.useRealTimers()
        })

        it('sets lockoutSeconds from VaultLockedOutError on a failed unlock', async () => {
            const { VaultLockedOutError } =
                await import('@perawallet/wallet-extension-vault-chrome')
            mocks.unlockVault.mockRejectedValue(new VaultLockedOutError(30))
            const { result } = renderHook(() => useUnlockScreen())
            act(() => result.current.setPassword('anypassword'))
            await act(() => result.current.handleUnlock())
            expect(result.current.lockoutSeconds).toBe(30)
        })

        it('counts down lockoutSeconds every second and stops at 0', async () => {
            const { VaultLockedOutError } =
                await import('@perawallet/wallet-extension-vault-chrome')
            mocks.unlockVault.mockRejectedValue(new VaultLockedOutError(2))
            const { result } = renderHook(() => useUnlockScreen())
            act(() => result.current.setPassword('anypassword'))
            await act(() => result.current.handleUnlock())
            expect(result.current.lockoutSeconds).toBe(2)

            act(() => vi.advanceTimersByTime(1000))
            expect(result.current.lockoutSeconds).toBe(1)

            act(() => vi.advanceTimersByTime(1000))
            expect(result.current.lockoutSeconds).toBe(0)
        })

        it('hydrates lockoutSeconds from getLockoutRemainingSeconds on mount', async () => {
            mocks.getLockoutRemainingSeconds.mockResolvedValue(15)
            const { result } = renderHook(() => useUnlockScreen())
            await act(async () => {})
            expect(result.current.lockoutSeconds).toBe(15)
        })

        it('handlePasskeyUnlock sets lockoutSeconds from VaultLockedOutError', async () => {
            const { VaultLockedOutError } =
                await import('@perawallet/wallet-extension-vault-chrome')
            mocks.unlockWithPasskey.mockRejectedValue(
                new VaultLockedOutError(45),
            )
            const { result } = renderHook(() => useUnlockScreen())
            await act(() => result.current.handlePasskeyUnlock())
            expect(result.current.lockoutSeconds).toBe(45)
            expect(result.current.hasPasskeyError).toBe(false)
        })
    })

    describe('password fallback while a passkey challenge is pending', () => {
        it('handleUnlock still performs a password unlock while isPasskeyPending is true', async () => {
            let resolvePasskey: () => void = () => {}
            mocks.unlockWithPasskey.mockImplementation(
                () =>
                    new Promise<void>(resolve => {
                        resolvePasskey = resolve
                    }),
            )
            const { result } = renderHook(() => useUnlockScreen())

            act(() => {
                void result.current.handlePasskeyUnlock()
            })
            expect(result.current.isPasskeyPending).toBe(true)
            expect(result.current.isSubmitting).toBe(false)

            act(() => result.current.setPassword('correctpassword'))
            await act(() => result.current.handleUnlock())

            expect(mocks.unlockVault).toHaveBeenCalledWith(
                'correctpassword',
                expect.anything(),
            )
            expect(result.current.password).toBe('')

            // Let the still-pending passkey challenge resolve so it doesn't
            // leak into other tests.
            await act(async () => {
                resolvePasskey()
            })
        })
    })
})
