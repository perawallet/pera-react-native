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
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearAllStores } from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    keepLateResult,
    LATE_RESULT_LIFETIME_MS,
    setLateResultsAllowed,
    takeLateResult,
    useLateResultsStore,
    watchConsent,
} from '../late-results'

const STORE_KEY = 'analytics-late-results-store'
const PROPERTIES = { entry_point: 'home', chain_id: 'algorand' }

const stored = () => getProvider().keyValueStorage.getItem(STORE_KEY)

describe('late results', () => {
    beforeEach(() => {
        vi.useRealTimers()
        useLateResultsStore.getState().resetState()
        useLateResultsStore.persist.clearStorage()
        setLateResultsAllowed(true)
    })

    it('gives a kept result back once', () => {
        keepLateResult('swap:1', PROPERTIES)

        expect(takeLateResult('swap:1')).toEqual({
            properties: PROPERTIES,
            startedAt: expect.any(Number),
        })
        expect(takeLateResult('swap:1')).toBeUndefined()
        expect(stored()).not.toContain('swap:1')
    })

    it('survives a restart', () => {
        keepLateResult('swap:1', PROPERTIES)
        const saved = stored()!
        useLateResultsStore.getState().resetState()
        getProvider().keyValueStorage.setItem(STORE_KEY, saved)
        void useLateResultsStore.persist.rehydrate()

        expect(takeLateResult('swap:1')?.properties).toEqual(PROPERTIES)
    })

    it('does not give back what another page already took', () => {
        keepLateResult('swap:1', PROPERTIES)
        getProvider().keyValueStorage.setItem(
            STORE_KEY,
            JSON.stringify({ state: { results: {} }, version: 1 }),
        )

        expect(takeLateResult('swap:1')).toBeUndefined()
    })

    it('forgets a result nobody learned in 30 days', () => {
        vi.useFakeTimers()
        keepLateResult('swap:1', PROPERTIES)
        vi.advanceTimersByTime(LATE_RESULT_LIFETIME_MS)

        expect(takeLateResult('swap:1')).toBeUndefined()
        keepLateResult('swap:2', PROPERTIES)
        expect(stored()).not.toContain('swap:1')
    })

    it('erases an expired result from the storage at the next start', () => {
        vi.useFakeTimers()
        keepLateResult('swap:1', PROPERTIES)
        vi.advanceTimersByTime(LATE_RESULT_LIFETIME_MS)

        setLateResultsAllowed(true)

        expect(stored()).not.toContain('swap:1')
    })

    it('erases what another extension page kept when consent is withdrawn', () => {
        keepLateResult('swap:1', PROPERTIES)
        const saved = stored()!
        useLateResultsStore.getState().resetState()
        getProvider().keyValueStorage.setItem(STORE_KEY, saved)

        setLateResultsAllowed(false)

        expect(stored()).not.toContain('swap:1')
    })

    it('leaves a result that is too young to be final', () => {
        vi.useFakeTimers()
        keepLateResult('swap:1', PROPERTIES)

        expect(takeLateResult('swap:1', 1000)).toBeUndefined()
        vi.advanceTimersByTime(1000)
        expect(takeLateResult('swap:1', 1000)).toBeDefined()
    })

    it('knows whether consent has held since a flow began', () => {
        const hasHeld = watchConsent()
        setLateResultsAllowed(true)
        expect(hasHeld()).toBe(true)

        setLateResultsAllowed(false)
        setLateResultsAllowed(true)
        expect(hasHeld()).toBe(false)
    })

    it('does not count a consent given after the flow began', () => {
        setLateResultsAllowed(false)
        const hasHeld = watchConsent()
        setLateResultsAllowed(true)

        expect(hasHeld()).toBe(false)
    })

    it('writes nothing without consent', () => {
        setLateResultsAllowed(false)
        useLateResultsStore.persist.clearStorage()

        keepLateResult('swap:1', PROPERTIES)
        setLateResultsAllowed(false)

        expect(stored()).toBeNull()
    })

    it('drops everything when consent is withdrawn', () => {
        keepLateResult('swap:1', PROPERTIES)

        setLateResultsAllowed(false)

        expect(stored()).not.toContain('swap:1')
        setLateResultsAllowed(true)
        expect(takeLateResult('swap:1')).toBeUndefined()
    })

    it('is erased with every other store by a wipe', () => {
        keepLateResult('swap:1', PROPERTIES)

        clearAllStores()

        expect(useLateResultsStore.getState().results).toEqual({})
        expect(stored() ?? '').not.toContain('swap:1')
    })

    it('never throws into the flow it reports on', () => {
        keepLateResult('swap:0', PROPERTIES)
        vi.spyOn(useLateResultsStore, 'setState').mockImplementation(() => {
            throw new Error('storage is full')
        })

        expect(keepLateResult('swap:1', PROPERTIES)).toBe(false)
        expect(() => setLateResultsAllowed(false)).not.toThrow()
        vi.restoreAllMocks()
    })
})
