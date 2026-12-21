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
import { describe, test, expect, beforeEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { CardStatus, FundingType, OnboardingStep } from '../../models'
import { withLoginPassword } from '../login-password'

const ALGORAND_TESTNET = { chainId: 'algorand', networkId: 'testnet' } as const
const ALGORAND_MAINNET = { chainId: 'algorand', networkId: 'mainnet' } as const

const readStoredPassword = () =>
    withLoginPassword(password => Promise.resolve(password))

const persistedState = (store: unknown) =>
    (
        store as {
            persist: {
                getOptions: () => {
                    partialize?: (state: unknown) => Record<string, unknown>
                }
            }
            getState: () => unknown
        }
    ).persist
        .getOptions()
        .partialize?.((store as { getState: () => unknown }).getState())

// Stores register once, at import, and vitest clears mock calls before every
// test, so registrations are kept here rather than on a vi.fn().
const registeredStores: Parameters<
    typeof import('@perawallet/wallet-core-shared').registerStore
>[0][] = []
vi.mock('@perawallet/wallet-core-shared', async importOriginal => {
    const original =
        await importOriginal<typeof import('@perawallet/wallet-core-shared')>()
    return {
        ...original,
        registerStore: (entry: (typeof registeredStores)[number]) => {
            registeredStores.push(entry)
        },
    }
})

describe('useCardStore', () => {
    beforeEach(async () => {
        const { useCardStore } = await import('../ux-store')
        useCardStore.getState().resetState()
    })

    test('setOnboardingStep updates the onboarding cursor', async () => {
        const { useCardStore } = await import('../ux-store')
        const { result } = renderHook(() => useCardStore())

        act(() => result.current.setOnboardingStep(OnboardingStep.Address))

        expect(result.current.onboardingStep).toBe(OnboardingStep.Address)
    })

    test('stores the onboarding contact inputs', async () => {
        const { useCardStore } = await import('../ux-store')
        const { result } = renderHook(() => useCardStore())

        act(() => {
            result.current.setEmail('john@example.com')
            result.current.setCountryIso('GB')
            result.current.setVerificationCode('PERA123')
        })

        expect(result.current.email).toBe('john@example.com')
        expect(result.current.countryIso).toBe('GB')
        expect(result.current.verificationCode).toBe('PERA123')
    })

    test('setPhone stores the phone inputs', async () => {
        const { useCardStore } = await import('../ux-store')
        const { result } = renderHook(() => useCardStore())

        act(() =>
            result.current.setPhone({
                phoneCountryCode: '44',
                phoneNumber: '7400846282',
            }),
        )

        expect(result.current.phoneCountryCode).toBe('44')
        expect(result.current.phoneNumber).toBe('7400846282')
    })

    test('the verification code is transient — never persisted', async () => {
        const { useCardStore } = await import('../ux-store')
        const { result } = renderHook(() => useCardStore())

        act(() => {
            result.current.setVerificationCode('123456')
        })

        expect(result.current.verificationCode).toBe('123456')
        // The persisted snapshot must exclude the OTP.
        const persisted = (
            useCardStore as unknown as {
                persist: {
                    getOptions: () => {
                        partialize?: (state: unknown) => Record<string, unknown>
                    }
                }
            }
        ).persist
            .getOptions()
            .partialize?.(useCardStore.getState())
        expect(persisted).not.toHaveProperty('verificationCode')
    })

    test('the onboarding tax ID stays in memory and goes with the onboarding progress', async () => {
        const { useCardStore } = await import('../ux-store')
        const { result } = renderHook(() => useCardStore())

        act(() => {
            result.current.setOnboardingTaxId({
                onboardingId: 'ob_1',
                tin: 'AB123456C',
                tinCountry: 'GB',
            })
        })

        expect(result.current.onboardingTaxId).toEqual({
            onboardingId: 'ob_1',
            tin: 'AB123456C',
            tinCountry: 'GB',
        })
        expect(persistedState(useCardStore)).not.toHaveProperty(
            'onboardingTaxId',
        )

        act(() => {
            result.current.resetOnboardingProgress()
        })

        expect(result.current.onboardingTaxId).toBeNull()
    })

    test('the KYC-started mark survives a relaunch but never follows another user', async () => {
        const { useCardStore } = await import('../ux-store')
        const { result } = renderHook(() => useCardStore())
        act(() => {
            result.current.adoptCardUser('user_1')
            result.current.setHasStartedKyc(true)
        })

        expect(result.current.hasStartedKyc).toBe(true)
        expect(persistedState(useCardStore)).toMatchObject({
            hasStartedKyc: true,
        })

        act(() => {
            result.current.adoptCardUser('user_1')
        })
        expect(result.current.hasStartedKyc).toBe(true)

        act(() => {
            result.current.adoptCardUser('user_2')
        })
        expect(result.current.hasStartedKyc).toBe(false)

        act(() => {
            result.current.setHasStartedKyc(true)
            result.current.resetOnboardingProgress()
        })
        expect(result.current.hasStartedKyc).toBe(false)
    })

    test('the password lives in the keystore, survives a restart and clears when onboarding restarts', async () => {
        const { useCardStore } = await import('../ux-store')
        const { result } = renderHook(() => useCardStore())

        await act(() => result.current.setPassword('Correct-Horse-1234'))

        expect(await readStoredPassword()).toBe('Correct-Horse-1234')
        const persisted = persistedState(useCardStore)
        expect(persisted).toHaveProperty('hasPassword', true)
        expect(JSON.stringify(persisted)).not.toContain('Correct-Horse-1234')

        act(() => result.current.resetOnboardingProgress())
        expect(result.current.hasPassword).toBe(false)
        expect(await readStoredPassword()).toBeNull()
    })

    test('a password the keystore refuses is not reported as held', async () => {
        const kms = await import('@perawallet/wallet-core-kms')
        vi.spyOn(kms, 'commitSecret').mockRejectedValueOnce(
            new Error('keystore locked'),
        )
        const { useCardStore } = await import('../ux-store')
        const { result } = renderHook(() => useCardStore())

        await act(() => result.current.setPassword('Correct-Horse-1234'))

        expect(result.current.hasPassword).toBe(false)
    })

    test('keeps the verified onboarding id across restarts until onboarding restarts', async () => {
        const { useCardStore } = await import('../ux-store')
        const { result } = renderHook(() => useCardStore())

        act(() => result.current.setVerifiedOnboardingId('ob_1'))
        const persisted = (
            useCardStore as unknown as {
                persist: {
                    getOptions: () => {
                        partialize?: (state: unknown) => Record<string, unknown>
                    }
                }
            }
        ).persist
            .getOptions()
            .partialize?.(useCardStore.getState())
        expect(persisted).toHaveProperty('verifiedOnboardingId', 'ob_1')

        act(() => result.current.resetOnboardingProgress())
        expect(result.current.verifiedOnboardingId).toBeNull()
    })

    test('the login budget counts attempts, locks, and clears with the password', async () => {
        const { useCardStore } = await import('../ux-store')
        const { result } = renderHook(() => useCardStore())

        await act(() => result.current.setPassword('Correct-Horse-1234'))
        act(() => {
            result.current.recordLoginAttempt({ isAutomatic: true, at: 1000 })
            result.current.recordLoginAttempt({ isAutomatic: false, at: 2000 })
        })
        expect(result.current.loginAttempts).toEqual({
            automatic: 1,
            total: 2,
            lastAt: 2000,
            isLocked: false,
        })
        const persisted = (
            useCardStore as unknown as {
                persist: {
                    getOptions: () => {
                        partialize?: (state: unknown) => Record<string, unknown>
                    }
                }
            }
        ).persist
            .getOptions()
            .partialize?.(useCardStore.getState())
        // Only the spacing survives a restart; the counts start over.
        expect(persisted).toHaveProperty('loginAttempts', {
            automatic: 0,
            total: 0,
            lastAt: 2000,
            isLocked: false,
        })

        act(() => result.current.markLoginLocked())
        expect(result.current.loginAttempts.isLocked).toBe(true)
        expect(result.current.hasPassword).toBe(false)
        expect(await readStoredPassword()).toBeNull()

        act(() => result.current.clearLoginSecrets())
        expect(result.current.loginAttempts).toEqual({
            automatic: 0,
            total: 0,
            lastAt: null,
            isLocked: false,
        })
    })

    test('setCodeVerificationError is transient and clears on reset', async () => {
        const { useCardStore } = await import('../ux-store')
        const { result } = renderHook(() => useCardStore())

        act(() => result.current.setCodeVerificationError('phone'))
        expect(result.current.codeVerificationError).toBe('phone')

        // It's a transient UI signal — excluded from the persisted snapshot.
        const persisted = (
            useCardStore as unknown as {
                persist: {
                    getOptions: () => {
                        partialize?: (state: unknown) => Record<string, unknown>
                    }
                }
            }
        ).persist
            .getOptions()
            .partialize?.(useCardStore.getState())
        expect(persisted).not.toHaveProperty('codeVerificationError')

        act(() => result.current.resetOnboardingProgress())
        expect(result.current.codeVerificationError).toBeNull()
    })

    test('email and phone KYC PII are never persisted', async () => {
        const { useCardStore } = await import('../ux-store')
        const { result } = renderHook(() => useCardStore())

        act(() => {
            result.current.setEmail('john@example.com')
            result.current.setPhone({
                phoneCountryCode: '44',
                phoneNumber: '7400846282',
            })
        })

        expect(result.current.email).toBe('john@example.com')
        expect(result.current.phoneNumber).toBe('7400846282')

        const persisted = (
            useCardStore as unknown as {
                persist: {
                    getOptions: () => {
                        partialize?: (state: unknown) => Record<string, unknown>
                    }
                }
            }
        ).persist
            .getOptions()
            .partialize?.(useCardStore.getState())
        expect(persisted).not.toHaveProperty('email')
        expect(persisted).not.toHaveProperty('phoneCountryCode')
        expect(persisted).not.toHaveProperty('phoneNumber')
    })

    test('resetState clears the onboarding contact inputs', async () => {
        const { useCardStore } = await import('../ux-store')
        const { result } = renderHook(() => useCardStore())

        act(() => {
            result.current.setEmail('john@example.com')
            result.current.setCountryIso('GB')
            result.current.setVerificationCode('PERA123')
            result.current.setPhone({
                phoneCountryCode: '44',
                phoneNumber: '7400846282',
            })
        })
        act(() => result.current.resetState())

        expect(result.current.email).toBeNull()
        expect(result.current.countryIso).toBeNull()
        expect(result.current.verificationCode).toBeNull()
        expect(result.current.phoneCountryCode).toBeNull()
        expect(result.current.phoneNumber).toBeNull()
    })

    test('setAllowMarketing / setAllowSms update the consent flags (default never-asked)', async () => {
        const { useCardStore } = await import('../ux-store')
        const { result } = renderHook(() => useCardStore())

        // Consent opt-ins start as "never asked" (null) — a resumed session
        // that skipped the Set-Password screen re-collects them at the address
        // step instead of recording a silent "denied".
        expect(result.current.allowMarketing).toBeNull()
        expect(result.current.allowSms).toBeNull()

        act(() => {
            result.current.setAllowMarketing(true)
            result.current.setAllowSms(true)
        })

        expect(result.current.allowMarketing).toBe(true)
        expect(result.current.allowSms).toBe(true)
    })

    test('setSelectedFundingType stores (and persists) the chosen funding type', async () => {
        const { useCardStore } = await import('../ux-store')
        const { result } = renderHook(() => useCardStore())

        expect(result.current.selectedFundingType).toBeNull()

        act(() => result.current.setSelectedFundingType(FundingType.Manual))

        expect(result.current.selectedFundingType).toBe(FundingType.Manual)
        // Persisted so the later card-creation step can read it on a cold resume.
        const persisted = (
            useCardStore as unknown as {
                persist: {
                    getOptions: () => {
                        partialize?: (state: unknown) => Record<string, unknown>
                    }
                }
            }
        ).persist
            .getOptions()
            .partialize?.(useCardStore.getState())
        expect(persisted?.selectedFundingType).toBe(FundingType.Manual)
    })

    test('adoptCardUser keeps the setup state for the same user and clears it for another', async () => {
        const { useCardStore } = await import('../ux-store')
        const { result } = renderHook(() => useCardStore())
        act(() => {
            result.current.adoptCardUser('user-a')
            result.current.setConnectedFundingSourceAddress('OWNERADDR')
            result.current.setEscrowCard({
                cardAddress: 'ESCROWCARDADDR',
                ownerAddress: 'OWNERADDR',
                scope: ALGORAND_TESTNET,
                txId: 'TX1',
            })
            result.current.setCardSnapshot({
                cardId: 'card_a',
                status: CardStatus.Active,
                panLast4: '1234',
            })
        })
        // Same user again (re-login): nothing is lost.
        act(() => result.current.adoptCardUser('user-a'))
        expect(result.current.escrowCardAddress).toBe('ESCROWCARDADDR')
        expect(result.current.connectedFundingSourceAddress).toBe('OWNERADDR')
        expect(result.current.lastKnownPanLast4).toBe('1234')
        // A different user: the card belongs to someone else's Baanx account.
        act(() => result.current.adoptCardUser('user-b'))
        expect(result.current.cardUserId).toBe('user-b')
        expect(result.current.escrowCardAddress).toBeNull()
        expect(result.current.escrowCardOwner).toBeNull()
        expect(result.current.connectedFundingSourceAddress).toBeNull()
        expect(result.current.selectedFundingType).toBeNull()
        expect(result.current.cardId).toBeNull()
        expect(result.current.lastKnownStatus).toBeNull()
        expect(result.current.lastKnownPanLast4).toBeNull()
        // The owner is persisted so the check survives a restart.
        const persisted = (
            useCardStore as unknown as {
                persist: {
                    getOptions: () => {
                        partialize?: (state: unknown) => Record<string, unknown>
                    }
                }
            }
        ).persist
            .getOptions()
            .partialize?.(useCardStore.getState())
        expect(persisted?.cardUserId).toBe('user-b')
    })

    test('setEscrowCard records owner + txId, persists, and survives resetOnboardingProgress', async () => {
        const { useCardStore } = await import('../ux-store')
        const { result } = renderHook(() => useCardStore())

        expect(result.current.escrowCardAddress).toBeNull()
        expect(result.current.escrowCardOwner).toBeNull()
        expect(result.current.escrowCardTxId).toBeNull()
        expect(result.current.escrowCardApproved).toBe(false)

        act(() =>
            result.current.setEscrowCard({
                cardAddress: 'ESCROWCARDADDR',
                ownerAddress: 'OWNERADDR',
                scope: ALGORAND_TESTNET,
                txId: 'TX1',
            }),
        )
        expect(result.current.escrowCardAddress).toBe('ESCROWCARDADDR')
        expect(result.current.escrowCardOwner).toBe('OWNERADDR')
        expect(result.current.escrowCardScopeKey).toBe('algorand/testnet')
        expect(result.current.escrowCardTxId).toBe('TX1')
        expect(result.current.escrowCardApproved).toBe(false)

        // Persisted (with owner + scope + txId) so a same-account,
        // same-scope retry reuses the created card.
        const persisted = (
            useCardStore as unknown as {
                persist: {
                    getOptions: () => {
                        partialize?: (state: unknown) => Record<string, unknown>
                    }
                }
            }
        ).persist
            .getOptions()
            .partialize?.(useCardStore.getState())
        expect(persisted?.escrowCardAddress).toBe('ESCROWCARDADDR')
        expect(persisted?.escrowCardOwner).toBe('OWNERADDR')
        expect(persisted?.escrowCardScopeKey).toBe('algorand/testnet')
        expect(persisted?.escrowCardTxId).toBe('TX1')
        expect(persisted?.escrowCardApproved).toBe(false)

        act(() => result.current.markEscrowCardApproved())
        expect(result.current.escrowCardApproved).toBe(true)

        // A created artifact, not onboarding progress — must survive a reset.
        act(() => result.current.resetOnboardingProgress())
        expect(result.current.escrowCardAddress).toBe('ESCROWCARDADDR')
        expect(result.current.escrowCardOwner).toBe('OWNERADDR')
        expect(result.current.escrowCardScopeKey).toBe('algorand/testnet')
        expect(result.current.escrowCardTxId).toBe('TX1')
        expect(result.current.escrowCardApproved).toBe(true)

        // Clearing with null drops everything, including the approval flag.
        act(() => result.current.setEscrowCard(null))
        expect(result.current.escrowCardAddress).toBeNull()
        expect(result.current.escrowCardOwner).toBeNull()
        expect(result.current.escrowCardScopeKey).toBeNull()
        expect(result.current.escrowCardTxId).toBeNull()
        expect(result.current.escrowCardApproved).toBe(false)

        // Full reset also clears it.
        act(() =>
            result.current.setEscrowCard({
                cardAddress: 'X',
                ownerAddress: 'Y',
                scope: ALGORAND_MAINNET,
                txId: 'TX2',
            }),
        )
        act(() => result.current.resetState())
        expect(result.current.escrowCardAddress).toBeNull()
        expect(result.current.escrowCardOwner).toBeNull()
        expect(result.current.escrowCardTxId).toBeNull()
    })

    test('setEscrowCard resets escrowCardApproved to false when replacing an approved card', async () => {
        const { useCardStore } = await import('../ux-store')
        const { result } = renderHook(() => useCardStore())

        act(() => {
            result.current.setEscrowCard({
                cardAddress: 'CARD1',
                ownerAddress: 'OWNER1',
                scope: ALGORAND_TESTNET,
                txId: 'TX1',
            })
            result.current.markEscrowCardApproved()
        })
        expect(result.current.escrowCardApproved).toBe(true)

        act(() =>
            result.current.setEscrowCard({
                cardAddress: 'CARD2',
                ownerAddress: 'OWNER2',
                scope: ALGORAND_TESTNET,
                txId: 'TX2',
            }),
        )
        expect(result.current.escrowCardApproved).toBe(false)
    })

    test('restoreEscrowCard adopts an approved card and connects its owner as the funding source', async () => {
        const { useCardStore } = await import('../ux-store')
        const { result } = renderHook(() => useCardStore())

        act(() =>
            result.current.restoreEscrowCard({
                cardAddress: 'CARD1',
                ownerAddress: 'OWNER1',
                scope: ALGORAND_MAINNET,
            }),
        )

        expect(result.current.escrowCardAddress).toBe('CARD1')
        expect(result.current.escrowCardOwner).toBe('OWNER1')
        expect(result.current.escrowCardScopeKey).toBe('algorand/mainnet')
        expect(result.current.escrowCardTxId).toBeNull()
        expect(result.current.escrowCardApproved).toBe(true)
        expect(result.current.connectedFundingSourceAddress).toBe('OWNER1')
    })

    test('setCardSnapshot stores the non-sensitive card hint', async () => {
        const { useCardStore } = await import('../ux-store')
        const { result } = renderHook(() => useCardStore())

        act(() =>
            result.current.setCardSnapshot({
                cardId: 'card_1',
                status: CardStatus.Active,
                panLast4: '1234',
            }),
        )

        expect(result.current.cardId).toBe('card_1')
        expect(result.current.lastKnownStatus).toBe(CardStatus.Active)
        expect(result.current.lastKnownPanLast4).toBe('1234')
    })

    test('setCardSnapshot(null) clears the card hint', async () => {
        const { useCardStore } = await import('../ux-store')
        const { result } = renderHook(() => useCardStore())
        act(() =>
            result.current.setCardSnapshot({
                cardId: 'card_1',
                status: CardStatus.Frozen,
                panLast4: '1234',
            }),
        )

        act(() => result.current.setCardSnapshot(null))

        expect(result.current.cardId).toBeNull()
        expect(result.current.lastKnownStatus).toBeNull()
        expect(result.current.lastKnownPanLast4).toBeNull()
    })

    test('resetState restores the initial defaults', async () => {
        const { useCardStore } = await import('../ux-store')
        const { result } = renderHook(() => useCardStore())

        act(() => {
            result.current.setOnboardingStep(OnboardingStep.Address)
            result.current.setTransactionFilters({ searchKey: 'coffee' })
        })
        act(() => result.current.resetState())

        expect(result.current.onboardingStep).toBe(OnboardingStep.EmailSend)
        expect(result.current.transactionFilters).toEqual({})
        expect(result.current.cardId).toBeNull()
    })

    test('resetOnboardingProgress clears onboarding fields but keeps card snapshot/filters', async () => {
        const { useCardStore } = await import('../ux-store')
        const { result } = renderHook(() => useCardStore())

        act(() => {
            result.current.setOnboardingStep(OnboardingStep.Completed)
            result.current.setEmail('john@example.com')
            result.current.setOnboardingId('onb_1')
            result.current.setConsentSetId('cs_1')
            result.current.setConnectedFundingSourceAddress('ADDR1')
            result.current.setSelectedFundingType(FundingType.Auto)
            result.current.setAllowMarketing(true)
            result.current.setAllowSms(true)
            // Card-snapshot / filters should survive a fresh sign-up.
            result.current.setCardSnapshot({
                cardId: 'card_1',
                status: CardStatus.Active,
                panLast4: '1234',
            })
            result.current.setTransactionFilters({ searchKey: 'coffee' })
        })
        // Persisted so a cross-reload retry can still link the consent set.
        const persisted = (
            useCardStore as unknown as {
                persist: {
                    getOptions: () => {
                        partialize?: (state: unknown) => Record<string, unknown>
                    }
                }
            }
        ).persist
            .getOptions()
            .partialize?.(useCardStore.getState())
        expect(persisted?.consentSetId).toBe('cs_1')

        act(() => result.current.resetOnboardingProgress())

        // Onboarding progress reset → setup checklist re-locks.
        expect(result.current.onboardingStep).toBe(OnboardingStep.EmailSend)
        expect(result.current.email).toBeNull()
        expect(result.current.onboardingId).toBeNull()
        expect(result.current.consentSetId).toBeNull()
        expect(result.current.connectedFundingSourceAddress).toBeNull()
        expect(result.current.selectedFundingType).toBeNull()
        // Back to "never asked" so a fresh sign-up re-collects the consents.
        expect(result.current.allowMarketing).toBeNull()
        expect(result.current.allowSms).toBeNull()
        // Card snapshot / filters preserved.
        expect(result.current.cardId).toBe('card_1')
        expect(result.current.lastKnownStatus).toBe(CardStatus.Active)
        expect(result.current.transactionFilters).toEqual({
            searchKey: 'coffee',
        })
    })

    test('registers clearStorage and resetState under card-store', async () => {
        await import('../ux-store')

        const registration = registeredStores.at(-1)!
        expect(registration?.name).toBe('card-store')
    })
})

describe('migrateCardUxState', () => {
    test('carries a v0 escrow network over as its scope key', async () => {
        const { migrateCardUxState } = await import('../ux-store')

        const migrated = migrateCardUxState(
            { escrowCardAddress: 'CARD', escrowCardNetwork: 'testnet' },
            0,
        )

        expect(migrated).toEqual({
            escrowCardAddress: 'CARD',
            escrowCardScopeKey: 'algorand/testnet',
        })
    })

    test.each([undefined, 'not-a-network', 42])(
        'degrades an unreadable v0 escrow network (%s) to null without dropping the rest',
        async escrowCardNetwork => {
            const { migrateCardUxState } = await import('../ux-store')

            const migrated = migrateCardUxState(
                { escrowCardAddress: 'CARD', escrowCardNetwork },
                0,
            )

            expect(migrated).toEqual({
                escrowCardAddress: 'CARD',
                escrowCardScopeKey: null,
            })
        },
    )

    test('leaves v1 state untouched', async () => {
        const { migrateCardUxState } = await import('../ux-store')
        const state = { escrowCardScopeKey: 'ethereum/sepolia' }

        expect(migrateCardUxState(state, 1)).toEqual(state)
    })
})

describe('card store cold start', () => {
    beforeEach(() => {
        vi.resetModules()
    })

    test('rehydrating a v0 blob lands the escrow network as a scope key', async () => {
        const { getProvider } =
            await import('@perawallet/wallet-extension-provider')
        getProvider().keyValueStorage.setItem(
            'card-store',
            JSON.stringify({
                state: {
                    escrowCardAddress: 'CARD',
                    escrowCardOwner: 'OWNER',
                    escrowCardNetwork: 'testnet',
                    escrowCardApproved: true,
                },
                version: 0,
            }),
        )

        const { useCardStore } = await import('../ux-store')
        await useCardStore.persist.rehydrate()

        const state = useCardStore.getState()
        expect(state.escrowCardAddress).toBe('CARD')
        expect(state.escrowCardApproved).toBe(true)
        expect(state.escrowCardScopeKey).toBe('algorand/testnet')
        expect(state).not.toHaveProperty('escrowCardNetwork')
    })
})
