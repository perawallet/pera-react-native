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

import { useLayoutEffect, type PropsWithChildren } from 'react'
import { act, cleanup, renderHook } from '@testing-library/react'
import { NavigationContext } from '@react-navigation/native'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAgeGateStore } from '@perawallet/wallet-core-device'
import { logger } from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { STALL_LIMIT_MS } from '@hooks/useHasStalled'
import { LockOverlayProvider } from '@hooks/useIsLockOverlayVisible'
import { useBottomSheetStore } from '@modules/bottom-sheet'

const { appStateListeners, appState } = vi.hoisted(() => ({
    appStateListeners: new Set<(state: string) => void>(),
    appState: { currentState: 'active' },
}))

vi.mock('react-native', async importOriginal => ({
    ...(await importOriginal<typeof import('react-native')>()),
    AppState: {
        get currentState() {
            return appState.currentState
        },
        addEventListener: (_type: string, cb: (state: string) => void) => {
            appStateListeners.add(cb)
            return { remove: () => appStateListeners.delete(cb) }
        },
    },
}))

// So that 'inactive' counts as leaving the foreground.
vi.mock('@utils/platform', async importOriginal => ({
    ...(await importOriginal<typeof import('@utils/platform')>()),
    isIOS: () => true,
}))

vi.mock('@modules/age-gate/components/AgeDeclarationContent', () => ({
    AgeDeclarationContent: () => null,
}))

import {
    AGE_DECLARATION_SHEET_ID,
    DEFERRED_RECHECK_DELAY_MS,
    useAgeGate,
} from '../useAgeGate'

type Answer = {
    status: 'adult' | 'minor' | 'unknown'
    source: 'platform'
    isDeferred?: boolean
}

const adult: Answer = { status: 'adult', source: 'platform' }
const unknown: Answer = { status: 'unknown', source: 'platform' }
const deferred: Answer = {
    status: 'unknown',
    source: 'platform',
    isDeferred: true,
}

const askPlatform = () => vi.mocked(getProvider().ageGate.requestAgeRange)

// The open request is module state in the resolver, so whatever a test leaves
// unanswered is answered after it.
const openAnswers: ((answer: Answer) => void)[] = []

const answerLater = () => {
    let settle: (answer: Answer) => void = () => undefined
    askPlatform().mockReturnValueOnce(
        new Promise<Answer>(resolve => {
            settle = resolve
            openAnswers.push(resolve)
        }),
    )
    return (answer: Answer) => wait(0, () => settle(answer))
}

const wait = (ms = 0, before?: () => void) =>
    act(async () => {
        before?.()
        await vi.advanceTimersByTimeAsync(ms)
    })

const goTo = (state: string) =>
    wait(0, () => {
        appState.currentState = state
        for (const listener of [...appStateListeners]) listener(state)
    })

const sheets = () => useBottomSheetStore.getState().requests

const reply = (answer: boolean) =>
    wait(0, () => {
        const store = useBottomSheetStore.getState()
        store.resolve(AGE_DECLARATION_SHEET_ID, answer)
        store.remove(AGE_DECLARATION_SHEET_ID)
    })

const closeWithoutReply = () =>
    wait(0, () => {
        const store = useBottomSheetStore.getState()
        store.dismiss(AGE_DECLARATION_SHEET_ID)
        store.remove(AGE_DECLARATION_SHEET_ID)
    })

const createScreen = (isFocusedAtStart = true) => {
    let isFocused = isFocusedAtStart
    const listeners: Record<string, Set<() => void>> = {
        focus: new Set(),
        blur: new Set(),
    }
    const navigation = {
        isFocused: () => isFocused,
        addListener: (event: string, cb: () => void) => {
            listeners[event].add(cb)
            return () => listeners[event].delete(cb)
        },
    }
    const move = (event: 'focus' | 'blur') =>
        wait(0, () => {
            isFocused = event === 'focus'
            for (const cb of [...listeners[event]]) cb()
        })
    return {
        focus: () => move('focus'),
        blur: () => move('blur'),
        wrapper: ({ children }: PropsWithChildren) => (
            <NavigationContext.Provider value={navigation as never}>
                {children}
            </NavigationContext.Provider>
        ),
    }
}

const mountGate = async (options?: Parameters<typeof renderHook>[1]) => {
    const view = renderHook(() => useAgeGate(), options)
    await wait()
    return view
}

describe('useAgeGate', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        appState.currentState = 'active'
        appStateListeners.clear()
        useAgeGateStore.getState().resetState()
        useBottomSheetStore.getState().registerBottomSheetHost()
        askPlatform().mockReset().mockResolvedValue(unknown)
    })

    afterEach(async () => {
        cleanup()
        await wait(0, () => {
            openAnswers.splice(0).forEach(settle => settle(deferred))
            useBottomSheetStore.getState().resetState()
        })
        vi.useRealTimers()
        vi.restoreAllMocks()
    })

    it.each(['adult', 'minor'] as const)(
        'uses a stored %s without asking the platform',
        async status => {
            useAgeGateStore.getState().setDecision(status, 'platform')

            const { result } = await mountGate()

            expect(result.current.status).toBe(status)
            expect(result.current.isAdult).toBe(status === 'adult')
            expect(result.current.isChecking).toBe(false)
            expect(askPlatform()).not.toHaveBeenCalled()
        },
    )

    it('waits for the app to become active before asking', async () => {
        appState.currentState = 'background'
        const answer = answerLater()

        const { result } = await mountGate()
        expect(askPlatform()).not.toHaveBeenCalled()
        expect(result.current.isChecking).toBe(true)

        await goTo('active')
        expect(askPlatform()).toHaveBeenCalledTimes(1)

        await answer(adult)
        expect(result.current.isAdult).toBe(true)
        expect(result.current.isChecking).toBe(false)
    })

    it('waits for its screen to be focused before asking', async () => {
        const screen = createScreen(false)

        await mountGate({ wrapper: screen.wrapper })
        expect(askPlatform()).not.toHaveBeenCalled()

        await screen.focus()
        expect(askPlatform()).toHaveBeenCalledTimes(1)
    })

    it('waits behind the lock overlay before asking', async () => {
        let isLocked = true
        const { rerender } = await mountGate({
            wrapper: ({ children }: PropsWithChildren) => (
                <LockOverlayProvider value={isLocked}>
                    {children}
                </LockOverlayProvider>
            ),
        })
        expect(askPlatform()).not.toHaveBeenCalled()

        isLocked = false
        await wait(0, () => rerender())

        expect(askPlatform()).toHaveBeenCalledTimes(1)
    })

    it('asks again after a deferred answer without the user doing anything', async () => {
        askPlatform()
            .mockResolvedValueOnce(deferred)
            .mockResolvedValueOnce(adult)

        const { result } = await mountGate()
        await wait(DEFERRED_RECHECK_DELAY_MS - 1)

        expect(askPlatform()).toHaveBeenCalledTimes(1)
        expect(result.current.isChecking).toBe(true)
        expect(useAgeGateStore.getState().status).toBeNull()
        expect(sheets()).toHaveLength(0)

        await wait(1)

        expect(askPlatform()).toHaveBeenCalledTimes(2)
        expect(result.current.isAdult).toBe(true)
    })

    it('holds a deferred check while the app is away and asks on return', async () => {
        const answer = answerLater()
        await mountGate()

        await goTo('background')
        await answer(deferred)
        await wait(DEFERRED_RECHECK_DELAY_MS * 5)
        expect(askPlatform()).toHaveBeenCalledTimes(1)

        await goTo('active')
        expect(askPlatform()).toHaveBeenCalledTimes(2)
    })

    it('does not ask twice when the app goes inactive while a check is running', async () => {
        const answer = answerLater()
        const { result } = await mountGate()

        await goTo('inactive')
        await goTo('active')
        expect(askPlatform()).toHaveBeenCalledTimes(1)

        await answer(adult)
        expect(result.current.isAdult).toBe(true)
    })

    it('offers a retry for a check that never returns and stores nothing', async () => {
        answerLater()
        const { result } = await mountGate()

        await wait(STALL_LIMIT_MS - 1)
        expect(result.current.hasStalled).toBe(false)

        await wait(1)
        expect(result.current.hasStalled).toBe(true)
        expect(result.current.isChecking).toBe(true)
        expect(useAgeGateStore.getState().status).toBeNull()

        answerLater()
        await wait(0, () => result.current.retry())

        expect(askPlatform()).toHaveBeenCalledTimes(2)
        expect(result.current.hasStalled).toBe(false)
    })

    it('follows the first request when it answers under 18 after a retry', async () => {
        const answerFirst = answerLater()
        const { result } = await mountGate()
        await wait(STALL_LIMIT_MS)
        answerLater()
        await wait(0, () => result.current.retry())

        await answerFirst({ status: 'minor', source: 'platform' })

        expect(result.current.status).toBe('minor')
        expect(result.current.isChecking).toBe(false)
    })

    it('ignores a first request with no decision that answers after a retry', async () => {
        const answerFirst = answerLater()
        const { result } = await mountGate()
        await wait(STALL_LIMIT_MS)
        answerLater()
        await wait(0, () => result.current.retry())

        await answerFirst(unknown)

        expect(sheets()).toHaveLength(0)
        expect(result.current.isChecking).toBe(true)
    })

    it.each(['adult', 'minor'] as const)(
        'closes our question when the platform answers %s under it',
        async status => {
            const answerFirst = answerLater()
            const { result } = await mountGate()
            await wait(STALL_LIMIT_MS)
            await wait(0, () => result.current.retry())
            expect(sheets()).toHaveLength(1)

            await answerFirst({ status, source: 'platform' })
            expect(sheets()[0]?.isVisible).toBe(false)

            // A tap that lands while the sheet is closing.
            await reply(status !== 'adult')

            expect(result.current.status).toBe(status)
            expect(useAgeGateStore.getState().source).toBe('platform')
            expect(sheets()).toHaveLength(0)
        },
    )

    it('uses an answer that takes ten minutes, from a single request', async () => {
        const answer = answerLater()
        const { result } = await mountGate()

        await wait(10 * 60_000)
        await answer(adult)

        expect(askPlatform()).toHaveBeenCalledTimes(1)
        expect(result.current.isAdult).toBe(true)
    })

    it('logs a failed check and leaves it to the retry button', async () => {
        const logError = vi.spyOn(logger, 'error').mockImplementation(() => {})
        askPlatform().mockRejectedValueOnce(new Error('boom'))

        const { result } = await mountGate()
        await wait(STALL_LIMIT_MS)

        expect(logError).toHaveBeenCalled()
        expect(askPlatform()).toHaveBeenCalledTimes(1)
        expect(result.current.hasStalled).toBe(true)
        expect(useAgeGateStore.getState().status).toBeNull()
    })

    it.each([
        [true, 'adult'],
        [false, 'minor'],
    ] as const)(
        'stores the reply %s to our question as %s',
        async (answer, status) => {
            const { result } = await mountGate()
            expect(sheets()).toHaveLength(1)

            await reply(answer)

            expect(result.current.status).toBe(status)
            expect(result.current.isChecking).toBe(false)
            expect(useAgeGateStore.getState().source).toBe('self-declared')
        },
    )

    it('stores nothing and asks again when the question is closed without a reply', async () => {
        const { result } = await mountGate()

        await closeWithoutReply()

        expect(useAgeGateStore.getState().status).toBeNull()
        expect(result.current.isChecking).toBe(true)
        expect(sheets()).toHaveLength(1)
        expect(askPlatform()).toHaveBeenCalledTimes(1)
    })

    it('stores nothing when the screens are torn down with the question open', async () => {
        const view = await mountGate()

        await wait(0, () => {
            view.unmount()
            useBottomSheetStore.getState().unregisterBottomSheetHost()
        })

        expect(useAgeGateStore.getState().status).toBeNull()
    })

    it('asks one question for two gates and both follow the answer', async () => {
        const first = await mountGate()

        const second = await mountGate()
        expect(askPlatform()).toHaveBeenCalledTimes(1)
        expect(sheets()).toHaveLength(1)

        await reply(true)

        expect(first.result.current.isAdult).toBe(true)
        expect(second.result.current.isAdult).toBe(true)
        expect(sheets()).toHaveLength(0)
    })

    it('opens one question when two gates get the same answer together', async () => {
        const first = renderHook(() => useAgeGate())
        const second = renderHook(() => useAgeGate())
        await wait()

        expect(askPlatform()).toHaveBeenCalledTimes(1)
        expect(sheets()).toHaveLength(1)
        expect(useAgeGateStore.getState().status).toBeNull()

        await reply(true)

        expect(first.result.current.isAdult).toBe(true)
        expect(second.result.current.isAdult).toBe(true)
    })

    it('shows no question once the gate is gone, and asks again on the next one', async () => {
        const answer = answerLater()
        const view = await mountGate()

        view.unmount()
        await answer(unknown)
        expect(sheets()).toHaveLength(0)

        await mountGate()
        expect(askPlatform()).toHaveBeenCalledTimes(2)
    })

    it('holds our question until the gate is visible without asking the platform again', async () => {
        const screen = createScreen()
        const answer = answerLater()
        await mountGate({ wrapper: screen.wrapper })

        await screen.blur()
        await answer(unknown)
        expect(sheets()).toHaveLength(0)

        await screen.focus()
        expect(sheets()).toHaveLength(1)
        expect(askPlatform()).toHaveBeenCalledTimes(1)
    })

    it('asks again when the stored decision is cleared under a mounted gate', async () => {
        askPlatform().mockResolvedValue(adult)
        const { result } = await mountGate()
        expect(result.current.isAdult).toBe(true)

        await wait(0, () => useAgeGateStore.getState().resetState())

        expect(askPlatform()).toHaveBeenCalledTimes(2)
    })

    it('retry asks the platform again despite a stored minor', async () => {
        useAgeGateStore.getState().setDecision('minor', 'platform')
        const answer = answerLater()
        const { result } = await mountGate()

        await wait(0, () => result.current.retry())
        expect(askPlatform()).toHaveBeenCalledTimes(1)
        expect(result.current.isChecking).toBe(true)

        await answer(adult)
        expect(result.current.isAdult).toBe(true)
        expect(result.current.isChecking).toBe(false)
    })

    const minor: Answer = { status: 'minor', source: 'platform' }

    // Another gate's re-check hangs long enough that ours sends its own request.
    const mountBesideSlowRecheck = async (
        options?: Parameters<typeof renderHook>[1],
    ) => {
        useAgeGateStore.getState().setDecision('minor', 'platform')
        const other = await mountGate()
        const answerOther = answerLater()
        await wait(0, () => other.result.current.retry())
        await wait(STALL_LIMIT_MS)
        const gate = await mountGate(options)
        return { gate, answerOther }
    }

    it('closes our question when another gate is told under 18 again', async () => {
        const { gate, answerOther } = await mountBesideSlowRecheck()
        await wait(0, () => gate.result.current.retry())
        expect(sheets()).toHaveLength(1)

        await answerOther(minor)
        expect(sheets()[0]?.isVisible).toBe(false)
        expect(gate.result.current.isChecking).toBe(false)

        // A tap that lands while the sheet is closing.
        await reply(true)

        expect(gate.result.current.status).toBe('minor')
        expect(useAgeGateStore.getState().source).toBe('platform')
        expect(sheets()).toHaveLength(0)
    })

    it('does not ask a due question once another gate is told under 18 again', async () => {
        const screen = createScreen()
        const { gate, answerOther } = await mountBesideSlowRecheck({
            wrapper: screen.wrapper,
        })
        const answerOurs = answerLater()
        await wait(0, () => gate.result.current.retry())
        await screen.blur()
        await answerOurs(unknown)

        await answerOther(minor)
        await screen.focus()

        expect(sheets()).toHaveLength(0)
        expect(gate.result.current.isChecking).toBe(false)
    })

    it('keeps our question when an outdated request answers under it', async () => {
        const answerFirst = answerLater()
        const { result } = await mountGate()
        await wait(STALL_LIMIT_MS)
        askPlatform().mockResolvedValueOnce(minor)
        await wait(0, () => result.current.retry())
        await wait(0, () => result.current.retry())
        expect(sheets()).toHaveLength(1)

        await answerFirst(adult)

        expect(sheets()[0]?.isVisible).toBe(true)
        expect(result.current.isChecking).toBe(true)
    })

    it('asks our question on a re-check of a stored minor and keeps it open', async () => {
        useAgeGateStore.getState().setDecision('minor', 'platform')
        const gate = await mountGate()
        await mountGate()

        await wait(0, () => gate.result.current.retry())

        expect(askPlatform()).toHaveBeenCalledTimes(1)
        expect(sheets()[0]?.isVisible).toBe(true)
        expect(gate.result.current.isChecking).toBe(true)
    })

    it('closes the question of an unmounted gate when the platform answers', async () => {
        const answerFirst = answerLater()
        const view = await mountGate()
        await wait(STALL_LIMIT_MS)
        await wait(0, () => view.result.current.retry())
        view.unmount()
        expect(sheets()[0]?.isVisible).toBe(true)

        await answerFirst(minor)
        expect(sheets()[0]?.isVisible).toBe(false)
        await reply(true)

        expect(useAgeGateStore.getState().status).toBe('minor')
        expect(useAgeGateStore.getState().source).toBe('platform')
    })

    it('lets the next gate ask after an unmounted gate’s question closes without a reply', async () => {
        const view = await mountGate()
        view.unmount()
        await closeWithoutReply()

        await mountGate()

        expect(sheets()[0]?.isVisible).toBe(true)
        expect(useAgeGateStore.getState().status).toBeNull()
    })

    it('ends both re-checks with one reply', async () => {
        useAgeGateStore.getState().setDecision('minor', 'platform')
        const first = await mountGate()
        const second = await mountGate()
        const answer = answerLater()
        await wait(0, () => first.result.current.retry())
        await wait(0, () => second.result.current.retry())
        await answer(unknown)
        expect(sheets()).toHaveLength(1)

        await reply(false)

        expect(first.result.current.isChecking).toBe(false)
        expect(second.result.current.isChecking).toBe(false)
        expect(sheets()).toHaveLength(0)
    })

    it('does not open a question decided between its render and its effect', async () => {
        useAgeGateStore.getState().setDecision('minor', 'platform')
        const screen = createScreen()
        let shouldDecide = false
        const { result } = renderHook(
            () => {
                const gate = useAgeGate()
                useLayoutEffect(() => {
                    if (!shouldDecide) return
                    shouldDecide = false
                    useAgeGateStore.getState().setDecision('minor', 'platform')
                })
                return gate
            },
            { wrapper: screen.wrapper },
        )
        const answer = answerLater()
        await wait(0, () => result.current.retry())
        await screen.blur()
        await answer(unknown)

        shouldDecide = true
        await screen.focus()

        expect(shouldDecide).toBe(false)
        expect(sheets()).toHaveLength(0)
    })
})
