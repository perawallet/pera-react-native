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
import { renderHook, act, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { type ChainScope } from '@perawallet/wallet-core-chain-contract'

type MockQuery = {
    state: {
        data?: { verificationState: string | null; phase?: string | null }
    }
}
type MockQueryOptions = {
    onboardingId: string | null
    enabled?: boolean
    refetchInterval?: number | false | ((query: MockQuery) => number | false)
}

const mockRefetch = vi.fn()
let mockVerificationState: string | null | undefined
let mockIsLoading = false
let mockDataUpdatedAt = 0
let mockErrorUpdatedAt = 0
let mockQueryScope: ChainScope | undefined
let mockQueryOptions: MockQueryOptions | undefined
let mockOnboardingStep = 'VERIFICATION'
let mockPhase: string | null = null
let mockQueryError: unknown = null

const queryData = () =>
    mockVerificationState === undefined
        ? undefined
        : { verificationState: mockVerificationState, phase: mockPhase }

// Stub the wrapped query and the store directly (the two sibling modules the
// hook composes) so the poll/give-up mechanics are exercised in isolation.
// `VerificationState` from ../models stays real, so the hook's state
// comparisons match the strings driven below.
vi.mock('../useOnboardingDetailsQuery', () => ({
    useOnboardingDetailsQuery: (
        scope: ChainScope,
        options: MockQueryOptions,
    ) => {
        mockQueryScope = scope
        mockQueryOptions = options
        return {
            data: queryData(),
            isLoading: mockIsLoading,
            refetch: mockRefetch,
            dataUpdatedAt: mockDataUpdatedAt,
            errorUpdatedAt: mockErrorUpdatedAt,
            error: mockQueryError,
        }
    },
}))

let mockIsAuthenticated = false
let mockUserVerificationState: string | undefined
let mockUserDataUpdatedAt = 0
let mockUserErrorUpdatedAt = 0
let mockUserQueryOptions: Omit<MockQueryOptions, 'onboardingId'> | undefined
vi.mock('../useCardSession', () => ({
    useCardSession: () => ({ isAuthenticated: mockIsAuthenticated }),
}))
vi.mock('../useCardUserQuery', () => ({
    useCardUserQuery: (
        _scope: ChainScope,
        options: Omit<MockQueryOptions, 'onboardingId'>,
    ) => {
        mockUserQueryOptions = options
        return {
            data:
                mockUserVerificationState === undefined
                    ? undefined
                    : {
                          id: 'u1',
                          verificationState: mockUserVerificationState,
                      },
            isLoading: false,
            refetch: mockRefetch,
            dataUpdatedAt: mockUserDataUpdatedAt,
            errorUpdatedAt: mockUserErrorUpdatedAt,
        }
    },
}))

let mockOnboardingId = 'mock-onboarding-id'
let mockVerifiedOnboardingId: string | null = null
const mockSetVerifiedOnboardingId = vi.fn()
vi.mock('../../store', () => ({
    useCardStore: (
        selector: (state: {
            onboardingId: string | null
            verifiedOnboardingId: string | null
            setVerifiedOnboardingId: (id: string | null) => void
            onboardingStep: string
        }) => unknown,
    ) =>
        selector({
            onboardingId: mockOnboardingId,
            verifiedOnboardingId: mockVerifiedOnboardingId,
            setVerifiedOnboardingId: mockSetVerifiedOnboardingId,
            onboardingStep: mockOnboardingStep,
        }),
}))

import { useOnboardingKycPoll } from '../useOnboardingKycPoll'

const SCOPES: ChainScope[] = [
    { chainId: 'algorand', networkId: 'mainnet' } as const,
    { chainId: 'ethereum', networkId: 'sepolia' },
]

/** Evaluates the interval the hook would schedule for the current data. */
const scheduledInterval = () => {
    const interval = mockQueryOptions?.refetchInterval
    return typeof interval === 'function'
        ? interval({ state: { data: queryData() } })
        : interval
}

beforeEach(() => {
    vi.clearAllMocks()
    mockVerificationState = undefined
    mockIsLoading = false
    mockDataUpdatedAt = 0
    mockErrorUpdatedAt = 0
    mockQueryScope = undefined
    mockQueryOptions = undefined
    mockOnboardingStep = 'VERIFICATION'
    mockPhase = null
    mockQueryError = null
    mockVerifiedOnboardingId = null
    mockOnboardingId = 'mock-onboarding-id'
    mockIsAuthenticated = false
    mockUserVerificationState = undefined
    mockUserDataUpdatedAt = 0
    mockUserErrorUpdatedAt = 0
    mockUserQueryOptions = undefined
    vi.useRealTimers()
})

describe.each(SCOPES)('useOnboardingKycPoll ($chainId)', SCOPE => {
    it('exposes the polled state and keeps polling while a decision is pending', () => {
        mockVerificationState = 'PENDING'
        const { result } = renderHook(() => useOnboardingKycPoll(SCOPE))

        expect(result.current.verificationState).toBe('PENDING')
        expect(result.current.hasPollTimedOut).toBe(false)
        expect(result.current.isStateUnknown).toBe(false)
        expect(scheduledInterval()).not.toBe(false)
    })

    it('polls every 4 s for the first minute, then every 15 s', () => {
        vi.useFakeTimers()
        mockVerificationState = 'PENDING'
        renderHook(() => useOnboardingKycPoll(SCOPE))

        expect(scheduledInterval()).toBe(4000)

        vi.advanceTimersByTime(61_000)
        expect(scheduledInterval()).toBe(15_000)
    })

    it('restarts the fast cadence when polling is restarted', () => {
        vi.useFakeTimers()
        mockVerificationState = 'PENDING'
        const { result } = renderHook(() => useOnboardingKycPoll(SCOPE))
        vi.advanceTimersByTime(61_000)

        act(() => {
            result.current.restartPolling()
        })

        expect(scheduledInterval()).toBe(4000)
    })

    it('reads the authenticated user instead of the onboarding record once a session exists', () => {
        mockIsAuthenticated = true
        mockVerificationState = 'UNVERIFIED'
        mockUserVerificationState = 'PENDING'

        const { result } = renderHook(() => useOnboardingKycPoll(SCOPE))

        expect(result.current.verificationState).toBe('PENDING')
        expect(mockQueryOptions?.enabled).toBe(false)
        expect(mockUserQueryOptions?.enabled).toBe(true)
        const interval = mockUserQueryOptions?.refetchInterval
        expect(
            typeof interval === 'function'
                ? interval({
                      state: { data: { verificationState: 'VERIFIED' } },
                  })
                : interval,
        ).toBe(false)
    })

    it('keeps watching a verified record until Baanx turns it into an account', () => {
        mockVerificationState = 'VERIFIED'
        mockPhase = 'MAILING_ADDRESS'
        const { result } = renderHook(() => useOnboardingKycPoll(SCOPE))

        expect(scheduledInterval()).not.toBe(false)
        expect(result.current.hasAccountSignal).toBe(false)
    })

    it('stops watching a verified record for the account after half an hour', () => {
        vi.useFakeTimers()
        mockVerificationState = 'VERIFIED'
        mockPhase = 'MAILING_ADDRESS'
        renderHook(() => useOnboardingKycPoll(SCOPE))
        expect(scheduledInterval()).toBe(4000)

        vi.advanceTimersByTime(30 * 60_000)

        expect(scheduledInterval()).toBe(false)
    })

    it('stops once the verified record says the account exists, and signals it', () => {
        mockVerificationState = 'VERIFIED'
        mockPhase = 'ACCOUNT'
        const { result } = renderHook(() => useOnboardingKycPoll(SCOPE))

        expect(scheduledInterval()).toBe(false)
        expect(result.current.hasAccountSignal).toBe(true)
    })

    it('signals the account once a record seen verified no longer resolves', async () => {
        mockVerifiedOnboardingId = 'mock-onboarding-id'
        mockVerificationState = 'VERIFIED'
        mockQueryError = {
            response: { status: 400 },
            data: { message: 'Invalid onboarding ID' },
        }
        const { result } = renderHook(() => useOnboardingKycPoll(SCOPE))

        await waitFor(() => expect(result.current.hasAccountSignal).toBe(true))
    })

    it('reads a record seen verified and gone on a cold start as verified, since only a verified record becomes an account', async () => {
        mockVerifiedOnboardingId = 'mock-onboarding-id'
        mockVerificationState = undefined
        mockQueryError = {
            response: { status: 404 },
            data: { message: 'Invalid onboarding ID' },
        }
        const { result } = renderHook(() => useOnboardingKycPoll(SCOPE))
        // Held as loading so the row never offers KYC on a gone record.
        expect(result.current.verificationState).toBeNull()
        expect(result.current.isLoading).toBe(true)

        await waitFor(() =>
            expect(result.current.verificationState).toBe('VERIFIED'),
        )
        expect(result.current.isLoading).toBe(false)
        expect(result.current.hasAccountSignal).toBe(true)
        expect(result.current.isRecordMissing).toBe(false)
        expect(scheduledInterval()).toBe(false)
    })

    it('does not trust a gone record this device never saw verified', async () => {
        // A wrong bridged id or a dropped Veriff-era record answers the same.
        mockVerificationState = undefined
        mockQueryError = {
            response: { status: 404 },
            data: { message: 'Invalid onboarding ID' },
        }
        const { result } = renderHook(() => useOnboardingKycPoll(SCOPE))

        await waitFor(() => expect(result.current.isRecordMissing).toBe(true))
        expect(result.current.verificationState).toBeNull()
        expect(result.current.hasAccountSignal).toBe(false)
        expect(result.current.isLoading).toBe(false)
    })

    it('polls the new record once a sign-in bridges a new onboarding id', async () => {
        mockVerificationState = undefined
        mockQueryError = {
            response: { status: 404 },
            data: { message: 'Invalid onboarding ID' },
        }
        const { result, rerender } = renderHook(() =>
            useOnboardingKycPoll(SCOPE),
        )
        await waitFor(() => expect(result.current.isRecordMissing).toBe(true))

        mockOnboardingId = 'user-2'
        mockQueryError = null
        mockVerificationState = 'PENDING'
        rerender()

        expect(result.current.isRecordMissing).toBe(false)
        expect(result.current.verificationState).toBe('PENDING')
        expect(scheduledInterval()).not.toBe(false)
    })

    it('forgets a gone record when polling is restarted', async () => {
        mockVerificationState = undefined
        mockQueryError = {
            response: { status: 404 },
            data: { message: 'Invalid onboarding ID' },
        }
        const { result } = renderHook(() => useOnboardingKycPoll(SCOPE))
        await waitFor(() => expect(result.current.isRecordMissing).toBe(true))

        act(() => {
            result.current.restartPolling()
        })

        expect(result.current.isRecordMissing).toBe(false)
        expect(mockRefetch).toHaveBeenCalled()
    })

    it('remembers the record it reads as verified', () => {
        mockVerificationState = 'VERIFIED'
        mockPhase = 'MAILING_ADDRESS'

        renderHook(() => useOnboardingKycPoll(SCOPE))

        expect(mockSetVerifiedOnboardingId).toHaveBeenCalledWith(
            'mock-onboarding-id',
        )
    })

    it('stops reading a record error as loading once it turns out to be an outage', async () => {
        mockVerificationState = undefined
        mockQueryError = { response: { status: 503 } }
        const { result } = renderHook(() => useOnboardingKycPoll(SCOPE))
        expect(result.current.isLoading).toBe(true)

        await waitFor(() => expect(result.current.isLoading).toBe(false))
        expect(result.current.verificationState).toBeNull()
        expect(result.current.hasAccountSignal).toBe(false)
    })

    it('does not read an outage as the account existing', async () => {
        mockVerificationState = 'VERIFIED'
        mockQueryError = { response: { status: 503 } }
        const { result } = renderHook(() => useOnboardingKycPoll(SCOPE))
        await act(async () => {
            await Promise.resolve()
        })

        expect(result.current.hasAccountSignal).toBe(false)
        expect(result.current.verificationState).toBe('VERIFIED')
    })

    it('passes the scope and enabled gate through to the query', () => {
        renderHook(() => useOnboardingKycPoll(SCOPE, { enabled: false }))

        expect(mockQueryOptions?.enabled).toBe(false)
        expect(mockQueryScope).toBe(SCOPE)
    })

    // Once the account exists the onboarding record is no longer the source
    // of truth; without a session to read the user instead, polling it would
    // only burn failing calls and flip a PENDING row into a bogus error.
    it('self-disables once registration completes, even when the caller enables it', () => {
        mockOnboardingStep = 'COMPLETED'
        renderHook(() => useOnboardingKycPoll(SCOPE, { enabled: true }))

        expect(mockQueryOptions?.enabled).toBe(false)
    })

    it('gives up after consecutive poll failures', () => {
        const { result, rerender } = renderHook(() =>
            useOnboardingKycPoll(SCOPE),
        )

        // Three consecutive failed polls (retry: 0 surfaces each error).
        for (const timestamp of [1, 2, 3]) {
            mockErrorUpdatedAt = timestamp
            act(() => rerender())
        }

        expect(result.current.hasPollTimedOut).toBe(true)
        expect(scheduledInterval()).toBe(false)
    })

    it('resets the failure streak when a poll succeeds in between', () => {
        mockVerificationState = 'PENDING'
        const { result, rerender } = renderHook(() =>
            useOnboardingKycPoll(SCOPE),
        )

        for (const timestamp of [1, 2]) {
            mockErrorUpdatedAt = timestamp
            act(() => rerender())
        }
        // A successful poll clears the streak…
        mockDataUpdatedAt = 10
        act(() => rerender())
        // …so a third failure is a fresh streak of one, not the limit.
        mockErrorUpdatedAt = 11
        act(() => rerender())

        expect(result.current.hasPollTimedOut).toBe(false)
    })

    it('gives up after the record stays UNVERIFIED for the whole poll budget', () => {
        mockVerificationState = 'UNVERIFIED'
        const { result, rerender } = renderHook(() =>
            useOnboardingKycPoll(SCOPE),
        )

        for (let poll = 1; poll <= 15; poll += 1) {
            mockDataUpdatedAt = poll
            act(() => rerender())
        }

        expect(result.current.hasPollTimedOut).toBe(true)
    })

    it('keeps watching a signed-in UNVERIFIED user, whom Baanx leaves that way during the review', () => {
        mockIsAuthenticated = true
        mockUserVerificationState = 'UNVERIFIED'
        const { result, rerender } = renderHook(() =>
            useOnboardingKycPoll(SCOPE),
        )

        for (let poll = 1; poll <= 30; poll += 1) {
            mockUserDataUpdatedAt = poll
            act(() => rerender())
        }

        expect(result.current.hasPollTimedOut).toBe(false)
        const interval = mockUserQueryOptions?.refetchInterval
        expect(
            typeof interval === 'function'
                ? interval({
                      state: { data: { verificationState: 'UNVERIFIED' } },
                  })
                : interval,
        ).not.toBe(false)
    })

    it('forgets a failure give-up once a signed-in UNVERIFIED read works again', () => {
        mockIsAuthenticated = true
        mockUserVerificationState = 'UNVERIFIED'
        const { result, rerender } = renderHook(() =>
            useOnboardingKycPoll(SCOPE),
        )
        for (const timestamp of [1, 2, 3]) {
            mockUserErrorUpdatedAt = timestamp
            act(() => rerender())
        }
        expect(result.current.hasPollTimedOut).toBe(true)

        mockUserDataUpdatedAt = 10
        act(() => rerender())

        expect(result.current.hasPollTimedOut).toBe(false)
    })

    it('gives up after the record stays unmodelled (unknown) for the poll budget', () => {
        // The endpoint maps unknown server states to null (data present). An
        // unknown state is "not reported back", so it must give up like
        // UNVERIFIED rather than poll forever.
        mockVerificationState = null
        const { result, rerender } = renderHook(() =>
            useOnboardingKycPoll(SCOPE),
        )

        for (let poll = 1; poll <= 15; poll += 1) {
            mockDataUpdatedAt = poll
            act(() => rerender())
        }

        expect(result.current.isStateUnknown).toBe(true)
        expect(result.current.hasPollTimedOut).toBe(true)
        expect(scheduledInterval()).toBe(false)
    })

    it('clears a stale give-up when the state transitions to a reported-back one', () => {
        mockVerificationState = 'UNVERIFIED'
        const { result, rerender } = renderHook(() =>
            useOnboardingKycPoll(SCOPE),
        )
        for (let poll = 1; poll <= 15; poll += 1) {
            mockDataUpdatedAt = poll
            act(() => rerender())
        }
        expect(result.current.hasPollTimedOut).toBe(true)

        // Baanx later reports PENDING (e.g. via the shared query cache) — the
        // stale UNVERIFIED give-up must clear so the row shows pending and the
        // poll resumes toward the decision.
        mockVerificationState = 'PENDING'
        mockDataUpdatedAt = 16
        act(() => rerender())

        expect(result.current.hasPollTimedOut).toBe(false)
        expect(scheduledInterval()).not.toBe(false)
    })

    it('mirrors the query loading flag (not a disabled/errored query)', () => {
        // Sourced from React Query's `isLoading`, so a disabled or errored query
        // (no data, but not fetching) reports false — consumers then fall
        // through to an actionable row instead of a stuck neutral one.
        mockIsLoading = true
        const { result, rerender } = renderHook(() =>
            useOnboardingKycPoll(SCOPE),
        )
        expect(result.current.isLoading).toBe(true)

        mockIsLoading = false
        mockVerificationState = 'PENDING'
        mockDataUpdatedAt = 1
        act(() => rerender())

        expect(result.current.isLoading).toBe(false)
    })

    it('does not report an unknown state before any data arrives', () => {
        const { result } = renderHook(() => useOnboardingKycPoll(SCOPE))

        expect(result.current.verificationState).toBeNull()
        expect(result.current.isStateUnknown).toBe(false)
    })

    it('restartPolling clears the give-up state and refetches', () => {
        const { result, rerender } = renderHook(() =>
            useOnboardingKycPoll(SCOPE),
        )
        for (const timestamp of [1, 2, 3]) {
            mockErrorUpdatedAt = timestamp
            act(() => rerender())
        }
        expect(result.current.hasPollTimedOut).toBe(true)

        act(() => {
            result.current.restartPolling()
        })

        expect(result.current.hasPollTimedOut).toBe(false)
        expect(mockRefetch).toHaveBeenCalled()
        expect(scheduledInterval()).not.toBe(false)
    })
})
