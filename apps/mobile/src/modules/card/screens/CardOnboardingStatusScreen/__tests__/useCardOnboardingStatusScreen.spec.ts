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

import { renderHook, act } from '@test-utils/render'
import { waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { FundingType, OnboardingStep } from '@perawallet/wallet-core-card'
import { config } from '@perawallet/wallet-core-config'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import { CardEvent } from '@analytics'

const mockFunnel = vi.hoisted(() => ({
    kycStateRead: vi.fn(),
}))
vi.mock('../../../utils/cardFunnel', () => ({ cardFunnel: mockFunnel }))

vi.mock('../../../hooks/useReportCardOpen', () => ({
    useReportCardOpen: vi.fn(),
}))

const { mockTrackEvent } = vi.hoisted(() => ({ mockTrackEvent: vi.fn() }))
vi.mock('@analytics', async () => {
    const actual = await vi.importActual<object>('@analytics')
    return { ...actual, trackEvent: mockTrackEvent }
})

const mockSetOnboardingStep = vi.fn()
const mockSetConnectedFundingSourceAddress = vi.fn()
const mockPickFundingSource = vi.fn()
const mockCanCreateCard = vi.fn()
// Hoisted so the `@modules/card/hooks` mock factory (hoisted above imports) can
// reference it without a temporal-dead-zone error.
const { mockCanAutoFund } = vi.hoisted(() => ({ mockCanAutoFund: vi.fn() }))
let mockVerificationState: string | null = null
let mockOnboardingStep: OnboardingStep = OnboardingStep.Verification
let mockConnectedAddress: string | null = null
let mockStoredFundingType: FundingType | null = null
let mockIsAuthenticated = false
let mockHasStartedKyc = false
let mockOnboardingRecord: {
    phase: string | null
    email: string | null
    countryOfResidence?: string | null
} = {
    phase: null,
    email: 'john@example.com',
}
let mockStoredCountryIso: string | null = 'GB'
const mockFinishRegistration = vi.fn()
const mockTryAgain = vi.fn()
const FINISH_IDLE = {
    accountPreparation: 'none',
    isLoginLocked: false,
    canTryAgain: false,
    handleTryAgain: mockTryAgain,
    handleSignIn: vi.fn(),
}
vi.mock('../useFinishRegistrationOnVerified', () => ({
    useFinishRegistrationOnVerified: (...args: unknown[]) =>
        mockFinishRegistration(...args),
}))
let mockIsCardOnOtherAccount = false
let mockIsCardLookupPending = false
vi.mock('../useStatusCardOnOtherAccount', () => ({
    useStatusCardOnOtherAccount: () => ({
        isCardOnOtherAccount: mockIsCardOnOtherAccount,
        isCardLookupPending: mockIsCardLookupPending,
    }),
}))
const mockGoToNextStep = vi.fn()

vi.mock('@perawallet/wallet-core-card', async () => {
    const actual = await vi.importActual<
        typeof import('@perawallet/wallet-core-card')
    >('@perawallet/wallet-core-card')
    return {
        ...actual,
        // The poll mechanics (give-up limits, restart) are unit-tested in the
        // card package's useOnboardingKycPoll.spec — here only the wiring matters.
        useOnboardingKycPoll: () => ({
            verificationState: mockVerificationState,
            isStateUnknown: mockIsStateUnknown,
            isLoading: mockIsLoading,
            hasPollTimedOut: mockHasPollTimedOut,
            hasAccountSignal: mockHasAccountSignal,
            isRecordMissing: mockIsRecordMissing,
            restartPolling: mockRestartPolling,
            refetch: vi.fn(),
        }),
        useFundingAddressLinkMutation: () => ({
            checkFundingAddress: mockCheckFundingAddress,
            isPending: false,
        }),
        useCardSession: () => ({ isAuthenticated: mockIsAuthenticated }),
        useOnboardingDetailsQuery: () => ({ data: mockOnboardingRecord }),
        useCardStore: Object.assign(
            (
                selector: (state: {
                    onboardingId: string | null
                    onboardingStep: OnboardingStep
                    connectedFundingSourceAddress: string | null
                    countryIso: string | null
                    contactVerificationId: string | null
                    email: string | null
                    hasStartedKyc: boolean
                }) => unknown,
            ) =>
                selector({
                    onboardingId: 'mock-onboarding-id',
                    onboardingStep: mockOnboardingStep,
                    connectedFundingSourceAddress: mockConnectedAddress,
                    countryIso: mockStoredCountryIso,
                    contactVerificationId: 'mock-contact-id',
                    email: null,
                    hasStartedKyc: mockHasStartedKyc,
                }),
        ),
        getCardFundingType: () => mockStoredFundingType,
        setCardOnboardingStep: (step: unknown) => mockSetOnboardingStep(step),
        setCardFundingSourceAddress: (address: unknown) =>
            mockSetConnectedFundingSourceAddress(address),
    }
})

// Keep the real account-type helpers (they read `type` off the account) and only stub the accounts list so the eligibility filter is real.
let mockAccounts: WalletAccount[] = []
let mockSelectedAddress: string | null = null
vi.mock('@perawallet/wallet-core-accounts', async () => {
    const actual = await vi.importActual<
        typeof import('@perawallet/wallet-core-accounts')
    >('@perawallet/wallet-core-accounts')
    return {
        ...actual,
        useAllAccounts: () => mockAccounts,
        useSelectedAccount: () =>
            mockSelectedAddress === null
                ? null
                : {
                      id: mockSelectedAddress,
                      custody: { kind: 'local', seed: null },
                      chains: { algorand: { address: mockSelectedAddress } },
                  },
    }
})

const mockLogout = vi.fn()
let mockHasPollTimedOut = false
const mockCheckFundingAddress = vi.fn()
const mockShowCardError = vi.fn()
let mockIsStateUnknown = false
let mockIsLoading = false
let mockHasAccountSignal = false
let mockIsRecordMissing = false
const mockRestartPolling = vi.fn()
vi.mock('@modules/card/hooks', async () => ({
    // Real support hook (over the mocked webview + capabilities) so the
    // in-app-vs-browser assertions below keep testing real behavior.
    ...(await vi.importActual<
        typeof import('../../../hooks/useOpenCardSupport')
    >('../../../hooks/useOpenCardSupport')),
    useCardOnboardingLogout: () => ({ handleLogout: mockLogout }),
    useCardOnboardingRouter: () => ({ goToNextStep: mockGoToNextStep }),
    useCardErrorToast: () => mockShowCardError,
    useCardFundingSourcePicker: () => ({
        pickFundingSource: mockPickFundingSource,
    }),
    useEscrowCardCreation: () => ({
        canCreateCard: mockCanCreateCard,
    }),
    // The picker's account filter is exercised elsewhere; here it just needs
    // to be a function the screen can pass through.
    isSigningCapableFundingSource: () => true,
    canAutoFund: mockCanAutoFund,
}))

const mockPushWebView = vi.fn()
vi.mock('@modules/webview', () => ({
    useWebView: () => ({ pushWebView: mockPushWebView }),
}))

const mockOpenURL = vi.fn()
vi.mock('react-native', async importOriginal => {
    const actual = await importOriginal<object>()
    return {
        ...actual,
        Linking: { openURL: (...args: unknown[]) => mockOpenURL(...args) },
    }
})

// Mutable capability map: mutate `mockCapabilities` per test to simulate the
// native-shaped (inAppWebView: true) and web-shaped (false) route capability
// maps without re-mocking.
const { mockCapabilities } = vi.hoisted(() => ({
    mockCapabilities: { inAppWebView: true },
}))

vi.mock('@routes/capabilities', () => ({
    routeCapabilities: mockCapabilities,
}))

const mockNavigate = vi.fn()
vi.mock('@hooks/useAppNavigation', () => ({
    useAppNavigation: () => ({ navigate: mockNavigate }),
}))

let mockRouteParams: { autoConnectSelected?: boolean } | undefined
const mockSetParams = vi.fn()

type BeforeRemoveEvent = {
    data: { action: { type: string } }
    preventDefault: () => void
}
let mockBeforeRemoveCallback: ((event: BeforeRemoveEvent) => void) | null = null
const mockAddListener = vi.fn(
    (event: string, callback: (e: BeforeRemoveEvent) => void) => {
        if (event === 'beforeRemove') mockBeforeRemoveCallback = callback
        return vi.fn() // unsubscribe
    },
)
vi.mock('@react-navigation/native', async () => {
    const actual = await vi.importActual<object>('@react-navigation/native')
    return {
        ...actual,
        useRoute: () => ({ params: mockRouteParams }),
        useNavigation: () => ({
            setParams: mockSetParams,
            addListener: mockAddListener,
        }),
    }
})

const mockErrorToast = vi.fn()
const mockInfoToast = vi.fn()
vi.mock('@hooks/useToast', () => ({
    useToast: () => ({
        successToast: vi.fn(),
        errorToast: mockErrorToast,
        infoToast: mockInfoToast,
        showToast: vi.fn(),
    }),
}))

vi.mock('@hooks/useLanguage')

let mockIsAutoFundingEnabled = true
vi.mock('@hooks/useIsCardAutoFundingEnabled', () => ({
    useIsCardAutoFundingEnabled: () => mockIsAutoFundingEnabled,
}))

import { useCardOnboardingStatusScreen } from '../useCardOnboardingStatusScreen'
import {
    custodyForType,
    type AlgorandAccountKind,
} from '@test-utils/accountCustody'

const account = (
    address: string,
    type: AlgorandAccountKind,
    {
        keyPairId,
        ...extra
    }: Partial<WalletAccount> & { keyPairId?: string } = {},
): WalletAccount => ({
    id: address,
    name: '',
    custody: custodyForType(type),
    chains: { algorand: { address, ...(keyPairId ? { keyPairId } : {}) } },
    ...extra,
})

beforeEach(() => {
    vi.clearAllMocks()
    // Free unless a test says otherwise: the preflight is not what is under
    // test in most of these.
    mockCheckFundingAddress.mockResolvedValue({
        state: 'unlinked',
        cardAddress: null,
    })
    Object.assign(mockCapabilities, { inAppWebView: true })
    mockVerificationState = null
    mockHasPollTimedOut = false
    mockIsStateUnknown = false
    mockIsLoading = false
    mockOnboardingStep = OnboardingStep.Verification
    mockHasAccountSignal = false
    mockIsRecordMissing = false
    mockConnectedAddress = null
    mockStoredFundingType = null
    mockAccounts = []
    mockRouteParams = undefined
    mockSelectedAddress = null
    mockBeforeRemoveCallback = null
    mockPickFundingSource.mockResolvedValue(null)
    mockCanCreateCard.mockReturnValue(true)
    mockCanAutoFund.mockReturnValue(true)
    mockIsAutoFundingEnabled = true
    mockIsAuthenticated = false
    mockHasStartedKyc = false
    mockOnboardingRecord = { phase: null, email: 'john@example.com' }
    mockStoredCountryIso = 'GB'
    mockFinishRegistration.mockReturnValue(FINISH_IDLE)
    mockIsCardOnOtherAccount = false
    mockIsCardLookupPending = false
})

// A finished registration as the later rows need it: the session exists and
// Baanx has verified the identity.
const completeRegistration = () => {
    mockOnboardingStep = OnboardingStep.Completed
    mockIsAuthenticated = true
    mockVerificationState = 'VERIFIED'
}

describe('useCardOnboardingStatusScreen', () => {
    it('reports pending while KYC is under review', () => {
        mockVerificationState = 'PENDING'
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        expect(result.current.documentsState).toBe('pending')
    })

    it('reports verified once the identity is confirmed', () => {
        mockVerificationState = 'VERIFIED'
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        expect(result.current.documentsState).toBe('verified')
    })

    it('reports rejected when verification failed', () => {
        mockVerificationState = 'REJECTED'
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        expect(result.current.documentsState).toBe('rejected')
    })

    it('reports unverified when the KYC was never submitted', () => {
        // The bug: an abandoned KYC (UNVERIFIED) used to render as "pending"
        // (submitted). It must be its own actionable state instead.
        mockVerificationState = 'UNVERIFIED'
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        expect(result.current.documentsState).toBe('unverified')
    })

    it('reports unverified while the KYC state is unknown', () => {
        mockVerificationState = null
        mockIsStateUnknown = true
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        expect(result.current.documentsState).toBe('unverified')
    })

    it('asks for a sign-in when registration completed but the session is gone', () => {
        // The account exists before KYC, so without a user to read there is
        // no verdict: neither "verified" nor a new KYC session is safe.
        mockOnboardingStep = OnboardingStep.Completed
        mockIsAuthenticated = false
        mockVerificationState = 'UNVERIFIED'
        mockConnectedAddress = 'ADDR1'
        mockAccounts = [account('ADDR1', 'standalone', { name: 'Spending' })]
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        expect(result.current.documentsState).toBe('record-missing')
        expect(result.current.isRegistrationComplete).toBe(false)
        expect(result.current.isFundsConnected).toBe(false)
    })

    describe('a session that exists before KYC', () => {
        beforeEach(() => {
            mockIsAuthenticated = true
            mockOnboardingStep = OnboardingStep.Completed
            mockConnectedAddress = 'ADDR1'
            mockAccounts = [
                account('ADDR1', 'standalone', { name: 'Spending' }),
            ]
        })

        it('still asks an unverified user to verify, and keeps the later steps locked', () => {
            mockVerificationState = 'UNVERIFIED'
            const { result } = renderHook(() => useCardOnboardingStatusScreen())

            expect(result.current.documentsState).toBe('unverified')
            expect(result.current.isRegistrationComplete).toBe(false)
            expect(result.current.isFundsConnected).toBe(false)
        })

        it('keeps the later steps locked while the documents are under review', () => {
            mockVerificationState = 'PENDING'
            const { result } = renderHook(() => useCardOnboardingStatusScreen())

            expect(result.current.documentsState).toBe('pending')
            expect(result.current.isFundsConnected).toBe(false)
        })

        it('unlocks the later steps once Baanx reports the identity verified', () => {
            mockVerificationState = 'VERIFIED'
            const { result } = renderHook(() => useCardOnboardingStatusScreen())

            expect(result.current.documentsState).toBe('verified')
            expect(result.current.isRegistrationComplete).toBe(true)
            expect(result.current.isFundsConnected).toBe(true)
        })

        it('stops asking to verify from scratch once KYC was started, without claiming the documents are in', () => {
            mockVerificationState = 'UNVERIFIED'
            mockHasStartedKyc = true
            const { result } = renderHook(() => useCardOnboardingStatusScreen())

            expect(result.current.documentsState).toBe('submitted-unconfirmed')
            expect(result.current.isFundsConnected).toBe(false)
        })

        it.each([false, true])(
            'offers a retry when the reads fail (KYC started: %s), since nothing else would restart them',
            hasStartedKyc => {
                mockVerificationState = 'UNVERIFIED'
                mockHasStartedKyc = hasStartedKyc
                mockHasPollTimedOut = true
                const { result } = renderHook(() =>
                    useCardOnboardingStatusScreen(),
                )

                expect(result.current.documentsState).toBe('error')
                act(() => {
                    result.current.handleRetryStatus()
                })
                expect(mockRestartPolling).toHaveBeenCalled()
            },
        )

        it('waits, then offers a retry, when the verdict cannot be read', () => {
            mockVerificationState = null
            const waiting = renderHook(() => useCardOnboardingStatusScreen())
            expect(waiting.result.current.documentsState).toBe('pending')
            expect(waiting.result.current.isRegistrationComplete).toBe(false)

            mockHasPollTimedOut = true
            const gaveUp = renderHook(() => useCardOnboardingStatusScreen())
            expect(gaveUp.result.current.documentsState).toBe('error')
        })
    })

    it('shows a neutral pending row (no verify CTA) while the state is still loading', () => {
        // A cold entry (e.g. a REJECTED sign-in resume) must not flash the
        // "verify" prompt before the first fetch lands.
        mockVerificationState = null
        mockIsLoading = true
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        expect(result.current.documentsState).toBe('pending')
    })

    it('keeps an unsubmitted KYC actionable even after the poll gives up', () => {
        // The give-up signal must not turn an unsubmitted KYC into the retry
        // "error" row — the right action is still "verify your account".
        mockVerificationState = 'UNVERIFIED'
        mockHasPollTimedOut = true
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        expect(result.current.documentsState).toBe('unverified')
    })

    it('sends the verify CTA to the KYC entry screen', () => {
        mockVerificationState = 'UNVERIFIED'
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        act(() => {
            result.current.handleVerifyIdentity()
        })

        expect(mockNavigate).toHaveBeenCalledWith('CardOnboardingVerification')
    })

    it('locks the documents row until every form is in', () => {
        mockOnboardingStep = OnboardingStep.Address
        mockVerificationState = 'UNVERIFIED'
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        expect(result.current.areDetailsSubmitted).toBe(false)
        expect(result.current.documentsState).toBe('locked')
    })

    it("trusts Baanx's phase over the device's step for the details row", () => {
        mockOnboardingStep = OnboardingStep.Verification
        mockOnboardingRecord = {
            phase: 'ADDITIONAL_DETAILS',
            email: 'john@example.com',
        }
        mockVerificationState = 'UNVERIFIED'
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        expect(result.current.areDetailsSubmitted).toBe(false)
    })

    it('marks the details done once the forms are in', () => {
        mockVerificationState = 'UNVERIFIED'
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        expect(result.current.areDetailsSubmitted).toBe(true)
        expect(result.current.documentsState).toBe('unverified')
    })

    it('hands the KYC verdict and the email to the finish-registration hook', () => {
        mockVerificationState = 'VERIFIED'
        renderHook(() => useCardOnboardingStatusScreen())

        expect(mockFinishRegistration).toHaveBeenLastCalledWith(
            expect.anything(),
            {
                verificationState: 'VERIFIED',
                areDetailsSubmitted: true,
                isRegistrationComplete: false,
                isAuthenticated: false,
                email: 'john@example.com',
                hasAccountSignal: false,
            },
        )
    })

    it('tells the finish-registration hook when a verified record still owes forms', () => {
        mockVerificationState = 'VERIFIED'
        mockOnboardingRecord = {
            phase: 'PERSONAL_INFORMATION',
            email: 'john@example.com',
        }
        renderHook(() => useCardOnboardingStatusScreen())

        expect(mockFinishRegistration).toHaveBeenLastCalledWith(
            expect.anything(),
            expect.objectContaining({ areDetailsSubmitted: false }),
        )
    })

    it('asks for a sign-in, without claiming the identity is verified, when the record went missing', () => {
        mockIsRecordMissing = true
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        expect(result.current.documentsState).toBe('record-missing')
    })

    it('reads every form as in once the record has become an account', () => {
        mockOnboardingStep = OnboardingStep.EmailSend
        mockVerificationState = 'VERIFIED'
        mockHasAccountSignal = true
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        expect(result.current.areDetailsSubmitted).toBe(true)
    })

    it.each([
        ['preparing', 'preparing'],
        ['slow', 'preparing-slow'],
        ['stalled', 'preparing-stalled'],
        ['sign-in', 'sign-in-required'],
    ])(
        'shows the account as being prepared (%s) while Baanx finishes it',
        (accountPreparation, documentsState) => {
            mockVerificationState = 'VERIFIED'
            mockFinishRegistration.mockReturnValue({
                ...FINISH_IDLE,
                accountPreparation,
            })

            const { result } = renderHook(() => useCardOnboardingStatusScreen())

            expect(result.current.documentsState).toBe(documentsState)
            expect(result.current.isRegistrationComplete).toBe(false)
        },
    )

    it('shows the locked account and offers no retry', () => {
        mockVerificationState = 'VERIFIED'
        mockFinishRegistration.mockReturnValue({
            ...FINISH_IDLE,
            isLoginLocked: true,
        })

        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        expect(result.current.documentsState).toBe('account-locked')
        expect(result.current.canTryAgain).toBe(false)
    })

    it('passes "Try again" through to the finish-registration hook', () => {
        mockVerificationState = 'VERIFIED'
        mockFinishRegistration.mockReturnValue({
            ...FINISH_IDLE,
            accountPreparation: 'preparing',
            canTryAgain: true,
        })
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        act(() => result.current.handleTryAgain())

        expect(result.current.canTryAgain).toBe(true)
        expect(mockTryAgain).toHaveBeenCalledTimes(1)
    })

    it("routes by the record's residence when this device holds none", () => {
        mockStoredCountryIso = null
        mockOnboardingStep = OnboardingStep.MailingAddress
        mockOnboardingRecord = {
            phase: 'MAILING_ADDRESS',
            email: 'john@example.com',
            countryOfResidence: 'US',
        }
        mockVerificationState = 'UNVERIFIED'
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        // A US record still owes its mailing address.
        expect(result.current.areDetailsSubmitted).toBe(false)
    })

    it('redirects a back action to the wallet home once KYC is verified', () => {
        mockVerificationState = 'VERIFIED'
        renderHook(() => useCardOnboardingStatusScreen())

        expect(mockBeforeRemoveCallback).not.toBeNull()
        const preventDefault = vi.fn()
        mockBeforeRemoveCallback?.({
            data: { action: { type: 'GO_BACK' } },
            preventDefault,
        })

        expect(preventDefault).toHaveBeenCalled()
        expect(mockNavigate).toHaveBeenCalledWith('TabBar', { screen: 'Home' })
    })

    it('leaves forward navigation untouched while KYC is verified', () => {
        mockVerificationState = 'VERIFIED'
        renderHook(() => useCardOnboardingStatusScreen())

        const preventDefault = vi.fn()
        mockBeforeRemoveCallback?.({
            data: { action: { type: 'NAVIGATE' } },
            preventDefault,
        })

        expect(preventDefault).not.toHaveBeenCalled()
    })

    it('keeps the default back behavior while KYC is not yet verified', () => {
        mockVerificationState = 'PENDING'
        renderHook(() => useCardOnboardingStatusScreen())

        expect(mockBeforeRemoveCallback).toBeNull()
    })

    describe('timed-out poll handling', () => {
        it('flips a reviewing (PENDING) row to error when the poll gives up', () => {
            mockVerificationState = 'PENDING'
            mockHasPollTimedOut = true
            const { result } = renderHook(() => useCardOnboardingStatusScreen())

            expect(result.current.documentsState).toBe('error')
        })

        it('restarts polling on retry after failures', () => {
            mockVerificationState = 'PENDING'
            mockHasPollTimedOut = true
            const { result } = renderHook(() => useCardOnboardingStatusScreen())

            act(() => {
                result.current.handleRetryStatus()
            })

            expect(mockRestartPolling).toHaveBeenCalled()
        })
    })

    it('opens the form the router picks from the phase and the stored step', () => {
        mockOnboardingStep = OnboardingStep.Address
        mockOnboardingRecord = {
            phase: 'PHYSICAL_ADDRESS',
            email: 'john@example.com',
        }
        mockVerificationState = 'UNVERIFIED'
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        act(() => {
            result.current.handleEnterDetails()
        })

        expect(mockGoToNextStep).toHaveBeenCalledWith({
            phase: 'PHYSICAL_ADDRESS',
            localStep: OnboardingStep.Address,
            verificationState: 'UNVERIFIED',
        })
    })

    it('unlocks the later steps only for a completed, verified registration', () => {
        mockOnboardingStep = OnboardingStep.Address
        mockVerificationState = 'VERIFIED'
        const notComplete = renderHook(() => useCardOnboardingStatusScreen())
        expect(notComplete.result.current.isRegistrationComplete).toBe(false)

        completeRegistration()
        const complete = renderHook(() => useCardOnboardingStatusScreen())
        expect(complete.result.current.isRegistrationComplete).toBe(true)
    })

    it('resolves the connected funding source from the wallet', () => {
        completeRegistration()
        mockConnectedAddress = 'ADDR1'
        mockAccounts = [account('ADDR1', 'standalone', { name: 'Spending' })]
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        expect(result.current.isFundsConnected).toBe(true)
        expect(result.current.connectedAccount?.chains.algorand?.address).toBe(
            'ADDR1',
        )
    })

    it('withholds card creation when the issued card is bound to another account', () => {
        completeRegistration()
        mockConnectedAddress = 'ADDR1'
        mockAccounts = [account('ADDR1', 'standalone', { name: 'Spending' })]
        mockIsCardOnOtherAccount = true
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        expect(result.current.isFundsConnected).toBe(false)
    })

    it('withholds card creation until Baanx says whether a card exists', () => {
        completeRegistration()
        mockConnectedAddress = 'ADDR1'
        mockAccounts = [account('ADDR1', 'standalone', { name: 'Spending' })]
        mockIsCardLookupPending = true
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        expect(result.current.isFundsConnected).toBe(false)
    })

    it('connects the chosen account locally, without linking it anywhere', async () => {
        // Baanx has no Algorand funding-source-link endpoint, and the preflight
        // below is a read: selecting an account still only records it locally,
        // and the create-card call is what binds the address on-chain.
        completeRegistration()
        mockPickFundingSource.mockResolvedValue(account('ADDR1', 'hdWallet'))
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        act(() => {
            result.current.handleConnectAccount('connect')
        })

        await waitFor(() =>
            expect(mockSetConnectedFundingSourceAddress).toHaveBeenCalledWith(
                'ADDR1',
            ),
        )
        expect(mockErrorToast).not.toHaveBeenCalled()
    })

    // The reported failure: the address belongs to another Baanx user, so
    // creation would 400 after three signing prompts. Refuse at selection.
    it('refuses an account another Baanx user already holds', async () => {
        completeRegistration()
        mockPickFundingSource.mockResolvedValue(account('ADDR1', 'hdWallet'))
        mockCheckFundingAddress.mockResolvedValue({
            state: 'linked_to_other',
            cardAddress: null,
        })
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        act(() => {
            result.current.handleConnectAccount('connect')
        })

        await waitFor(() => expect(mockShowCardError).toHaveBeenCalled())
        expect(mockSetConnectedFundingSourceAddress).not.toHaveBeenCalled()
        expect(mockTrackEvent).not.toHaveBeenCalledWith(
            CardEvent.CreateVerifyAccountSelect,
        )
    })

    // Linked to this user with no card yet is the resumable case: the backend
    // finishes the half-made creation, so it must not be refused here.
    it('accepts an account this user already holds', async () => {
        completeRegistration()
        mockPickFundingSource.mockResolvedValue(account('ADDR1', 'hdWallet'))
        mockCheckFundingAddress.mockResolvedValue({
            state: 'linked_to_caller',
            cardAddress: null,
        })
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        act(() => {
            result.current.handleConnectAccount('connect')
        })

        await waitFor(() =>
            expect(mockSetConnectedFundingSourceAddress).toHaveBeenCalledWith(
                'ADDR1',
            ),
        )
        expect(mockShowCardError).not.toHaveBeenCalled()
    })

    // An unanswerable preflight is not a refusal: the create call stays the
    // backstop, so a failed check must not block a legitimate account.
    it('connects anyway when the preflight cannot be answered', async () => {
        completeRegistration()
        mockPickFundingSource.mockResolvedValue(account('ADDR1', 'hdWallet'))
        mockCheckFundingAddress.mockRejectedValue(new Error('offline'))
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        act(() => {
            result.current.handleConnectAccount('connect')
        })

        await waitFor(() =>
            expect(mockSetConnectedFundingSourceAddress).toHaveBeenCalledWith(
                'ADDR1',
            ),
        )
        expect(mockShowCardError).not.toHaveBeenCalled()
    })

    it('does nothing when the picker resolves without an account', async () => {
        completeRegistration()
        mockPickFundingSource.mockResolvedValue(null)
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        act(() => {
            result.current.handleConnectAccount('connect')
        })

        await act(async () => {})
        expect(mockSetConnectedFundingSourceAddress).not.toHaveBeenCalled()
    })

    it('seeds the funding type from the persisted store on mount', () => {
        mockStoredFundingType = FundingType.Manual
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        expect(result.current.selectedFundingType).toBe(FundingType.Manual)
    })

    it('defaults the funding type to Auto and lets the user change it', () => {
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        expect(result.current.selectedFundingType).toBe(FundingType.Auto)

        act(() => {
            result.current.handleSelectFundingType(FundingType.Manual)
        })

        expect(result.current.selectedFundingType).toBe(FundingType.Manual)
        expect(mockTrackEvent).toHaveBeenCalledWith(
            CardEvent.CreateCardManualFunding,
        )

        act(() => {
            result.current.handleSelectFundingType(FundingType.Auto)
        })

        expect(mockTrackEvent).toHaveBeenCalledWith(
            CardEvent.CreateCardAutoFunding,
        )
    })

    it('tracks connect vs change through the source argument', async () => {
        completeRegistration()
        mockPickFundingSource.mockResolvedValue(null)
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        act(() => {
            result.current.handleConnectAccount('connect')
        })
        expect(mockTrackEvent).toHaveBeenCalledWith(
            CardEvent.CreateConnectWallet,
        )

        act(() => {
            result.current.handleConnectAccount('change')
        })
        expect(mockTrackEvent).toHaveBeenCalledWith(
            CardEvent.CreateCardChangeAccount,
        )
        // The picker resolved without an account, so no selection event fires.
        await act(async () => {})
        expect(mockTrackEvent).not.toHaveBeenCalledWith(
            CardEvent.CreateVerifyAccountSelect,
        )
    })

    it('tracks the account selection once the picker resolves', async () => {
        completeRegistration()
        mockPickFundingSource.mockResolvedValue(account('ADDR1', 'hdWallet'))
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        act(() => {
            result.current.handleConnectAccount('connect')
        })

        await waitFor(() =>
            expect(mockTrackEvent).toHaveBeenCalledWith(
                CardEvent.CreateVerifyAccountSelect,
            ),
        )
    })

    it('navigates to the signing screen with the selected funding type when the account can sign', () => {
        completeRegistration()
        mockConnectedAddress = 'ADDR1'
        mockAccounts = [account('ADDR1', 'standalone')]
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        act(() => {
            result.current.handleSelectFundingType(FundingType.Manual)
        })
        act(() => {
            result.current.handleCreatePeraCard()
        })

        expect(mockNavigate).toHaveBeenCalledWith('CardOnboardingSigning', {
            fundingType: FundingType.Manual,
        })
        expect(mockErrorToast).not.toHaveBeenCalled()
    })

    it('rejects Create when there is no signing-capable connected account', () => {
        // No funds connected → creation can't sign the ownership proof.
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        act(() => {
            result.current.handleCreatePeraCard()
        })

        expect(mockErrorToast).toHaveBeenCalledWith(
            'peraCard.setup_status.create_card_account_error_title',
            'peraCard.setup_status.create_card_account_error_body',
        )
        expect(mockNavigate).not.toHaveBeenCalledWith(
            'CardOnboardingSigning',
            expect.anything(),
        )
    })

    it('rejects Create for a connected account that cannot sign (e.g. Ledger)', () => {
        completeRegistration()
        mockConnectedAddress = 'ADDR1'
        mockAccounts = [account('ADDR1', 'hardware')]
        mockCanCreateCard.mockReturnValue(false)
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        act(() => {
            result.current.handleCreatePeraCard()
        })

        expect(mockErrorToast).toHaveBeenCalled()
        expect(mockNavigate).not.toHaveBeenCalledWith(
            'CardOnboardingSigning',
            expect.anything(),
        )
    })

    it('flags auto funding unavailable when the connected account cannot sign', () => {
        completeRegistration()
        mockConnectedAddress = 'ADDR1'
        mockAccounts = [account('ADDR1', 'hardware')]
        mockCanAutoFund.mockReturnValue(false)
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        expect(result.current.isAutoFundingUnavailable).toBe(true)
    })

    it('falls back from Auto to Manual when the connected account cannot sign', () => {
        completeRegistration()
        mockConnectedAddress = 'ADDR1'
        mockAccounts = [account('ADDR1', 'hardware')]
        mockCanAutoFund.mockReturnValue(false)
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        // Auto is impossible for a non-signing account, so the default Auto
        // selection migrates to Manual instead of staying stuck on the
        // disabled Auto option.
        expect(result.current.selectedFundingType).toBe(FundingType.Manual)
    })

    it('disables Auto for a Ledger account even when it can create a card', () => {
        // Auto availability is decoupled from card creation: a Ledger creates
        // a card but can never sign the AutoDraw LSig (canAutoFund false).
        completeRegistration()
        mockConnectedAddress = 'ADDR1'
        mockAccounts = [
            account('ADDR1', 'hardware', {
                hardwareDetails: { manufacturer: 'ledger' },
            } as Partial<WalletAccount>),
        ]
        mockCanCreateCard.mockReturnValue(true)
        mockCanAutoFund.mockReturnValue(false)
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        expect(result.current.isLedgerAccount).toBe(true)
        expect(result.current.isAutoFundingUnavailable).toBe(true)
        expect(result.current.selectedFundingType).toBe(FundingType.Manual)
    })

    it('flags auto funding unavailable when the kill-switch flag is off', () => {
        completeRegistration()
        mockConnectedAddress = 'ADDR1'
        mockAccounts = [account('ADDR1', 'standalone')]
        mockIsAutoFundingEnabled = false
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        expect(result.current.isAutoFundingUnavailable).toBe(true)
        expect(result.current.isAutoFundingEnabled).toBe(false)
    })

    it('migrates the Auto default to Manual when the kill-switch flag is off', () => {
        completeRegistration()
        mockConnectedAddress = 'ADDR1'
        mockAccounts = [account('ADDR1', 'standalone')]
        mockIsAutoFundingEnabled = false
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        expect(result.current.selectedFundingType).toBe(FundingType.Manual)
    })

    it('wires logout and the support link', () => {
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        act(() => {
            result.current.handleLogout()
            result.current.handleOpenSupport()
        })

        expect(mockLogout).toHaveBeenCalled()
        expect(mockPushWebView).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'card-support' }),
        )
        expect(mockOpenURL).not.toHaveBeenCalled()
    })

    it('opens support in a browser tab when inAppWebView is off (web)', () => {
        Object.assign(mockCapabilities, { inAppWebView: false })
        const { result } = renderHook(() => useCardOnboardingStatusScreen())

        act(() => {
            result.current.handleOpenSupport()
        })

        expect(mockOpenURL).toHaveBeenCalledWith(config.supportBaseUrl)
        expect(mockPushWebView).not.toHaveBeenCalled()
    })

    describe('auto-connect after add-account', () => {
        it('connects the selected account locally on return with the flag, then clears it', () => {
            mockRouteParams = { autoConnectSelected: true }
            mockSelectedAddress = 'NEW_ADDR'

            renderHook(() => useCardOnboardingStatusScreen())

            expect(mockSetConnectedFundingSourceAddress).toHaveBeenCalledWith(
                'NEW_ADDR',
            )
            expect(mockSetParams).toHaveBeenCalledWith({
                autoConnectSelected: undefined,
            })
        })

        it('does nothing without the flag', () => {
            mockRouteParams = undefined
            mockSelectedAddress = 'NEW_ADDR'

            renderHook(() => useCardOnboardingStatusScreen())

            expect(mockSetConnectedFundingSourceAddress).not.toHaveBeenCalled()
        })

        it('does nothing when the selected account is already connected', () => {
            mockRouteParams = { autoConnectSelected: true }
            mockSelectedAddress = 'ADDR1'
            mockConnectedAddress = 'ADDR1'

            renderHook(() => useCardOnboardingStatusScreen())

            expect(mockSetConnectedFundingSourceAddress).not.toHaveBeenCalled()
        })
    })
})
