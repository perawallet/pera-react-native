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

const logEvent = vi.hoisted(() => vi.fn())

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({ analytics: { logEvent } }),
}))

vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useNetworkStore: { getState: () => ({ mode: 'live' }) },
}))

import {
    EVENTS,
    MAX_DURATION_SECONDS,
    type AnalyticsEvent,
    type PropertySpec,
} from '../catalog'
import { sanitizeProperties, track } from '../track'

const trackUntyped = track as (name: string, properties?: unknown) => void

// https://firebase.google.com/docs/reference/android/com/google/firebase/analytics/FirebaseAnalytics.Event
// plus the names @react-native-firebase/analytics refuses to log.
const RESERVED_NAMES = [
    'ad_activeview',
    'ad_click',
    'ad_exposure',
    'ad_impression',
    'ad_query',
    'ad_reward',
    'adunit_exposure',
    'app_background',
    'app_clear_data',
    'app_exception',
    'app_remove',
    'app_store_refund',
    'app_store_subscription_cancel',
    'app_store_subscription_convert',
    'app_store_subscription_renew',
    'app_uninstall',
    'app_update',
    'app_upgrade',
    'dynamic_link_app_open',
    'dynamic_link_app_update',
    'dynamic_link_first_open',
    'error',
    'first_open',
    'first_visit',
    'in_app_purchase',
    'notification_dismiss',
    'notification_foreground',
    'notification_open',
    'notification_receive',
    'os_update',
    'session_start',
    'session_start_with_rollout',
    'user_engagement',
]

const PRIVATE_VALUES: unknown[] = [
    'VCMJKWOY5P5P7SKMZFFOCEROPJCZOTIJMNIYNUCKH7LRO45JMJP6UYBIJA',
    '0x52908400098527886E0F7030069857D2E4169EE7',
    '0x88df016429689c079f3b2f6ad39fa052532c56795b733da78a91ebe6a713944b',
    'abandon abandon abandon abandon abandon abandon abandon about',
    'https://dapp.example/account/VCMJ?tab=swap',
    'My savings',
    '1234.567891',
    1234.567891,
    -5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    31_566_704n,
    { address: 'VCMJKWOY5P5P7SKM' },
    ['VCMJKWOY5P5P7SKM'],
    () => 'VCMJKWOY5P5P7SKM',
    Symbol('VCMJKWOY5P5P7SKM'),
]

const eventNames = Object.keys(EVENTS) as AnalyticsEvent[]
const specsOf = (event: AnalyticsEvent): Record<string, PropertySpec> =>
    EVENTS[event]

const isAllowed = (value: unknown, spec: PropertySpec): boolean => {
    if (spec === 'boolean') return value === 'true' || value === 'false'
    if (spec === 'seconds')
        return (
            Number.isInteger(value) &&
            (value as number) >= 0 &&
            (value as number) <= MAX_DURATION_SECONDS
        )
    return value === 'other' || spec.includes(value as string)
}

describe('event catalog', () => {
    it.each(eventNames)('%s is a name every platform accepts', name => {
        // The test-network prefix takes 2 of the 40 characters.
        expect(name).toMatch(/^[a-z][a-z0-9_]{0,37}$/)
        expect(name).not.toMatch(/^(firebase_|google_|ga_)/)
        expect(RESERVED_NAMES).not.toContain(name)
    })

    it.each(eventNames)('%s stays inside the parameter limits', name => {
        const specs = Object.entries(specsOf(name))
        expect(specs.length).toBeLessThanOrEqual(25)
        for (const [key, spec] of specs) {
            expect(key).toMatch(/^[a-z][a-z0-9_]{0,39}$/)
            expect(key).not.toMatch(/^(firebase_|google_|ga_)/)
            // GA4 reads these as where the visitor came from.
            expect(['source', 'medium', 'campaign']).not.toContain(key)
            if (typeof spec === 'string') continue
            for (const value of spec) {
                expect(value.length).toBeGreaterThan(0)
                expect(value.length).toBeLessThanOrEqual(100)
            }
        }
    })

    it('fits the custom dimensions of a standard property', () => {
        const keys = new Set(eventNames.flatMap(e => Object.keys(specsOf(e))))
        expect(keys.size).toBeLessThanOrEqual(50)
    })
})

describe('track', () => {
    beforeEach(() => {
        logEvent.mockReset()
    })

    it.each(eventNames)('%s never carries a private value', name => {
        const specs = specsOf(name)
        for (const hostile of PRIVATE_VALUES) {
            logEvent.mockClear()
            const everyProperty = Object.fromEntries(
                Object.keys(specs).map(key => [key, hostile]),
            )
            trackUntyped(name, { ...everyProperty, address: hostile })

            const [, sent = {}] = logEvent.mock.calls[0] as [
                string,
                Record<string, unknown>?,
            ]
            expect(Object.keys(specs)).toEqual(
                expect.arrayContaining(Object.keys(sent)),
            )
            for (const [key, value] of Object.entries(sent)) {
                expect(isAllowed(value, specs[key]!)).toBe(true)
            }
        }
    })

    it('sends listed values as they are', () => {
        track('swap_open', { entry_point: 'home', chain_id: 'algorand' })

        expect(logEvent).toHaveBeenCalledExactlyOnceWith('swap_open', {
            entry_point: 'home',
            chain_id: 'algorand',
        })
    })

    it('sends an event that has no properties', () => {
        track('backup_complete')

        expect(logEvent).toHaveBeenCalledExactlyOnceWith('backup_complete', {})
    })

    it('ignores an event the catalog does not list', () => {
        trackUntyped('VCMJKWOY5P5P7SKM')
        trackUntyped('toString')
        trackUntyped({
            address: 'VCMJKWOY5P5P7SKM',
            toString: () => 'swap_open',
        } as never)

        expect(logEvent).not.toHaveBeenCalled()
    })

    it('never throws into the flow it measures', () => {
        const throwing = {
            get entry_point(): never {
                throw new Error('boom')
            },
        }

        expect(() => trackUntyped('card_open', throwing)).not.toThrow()
    })
})

describe('sanitizeProperties', () => {
    it('drops a property that was not known', () => {
        expect(
            sanitizeProperties('swap_open', {
                entry_point: 'tab',
                chain_id: undefined,
            }),
        ).toEqual({ entry_point: 'tab' })
    })

    it('replaces a value outside the list with other', () => {
        expect(
            sanitizeProperties('card_open', { entry_point: 'somewhere' }),
        ).toEqual({ entry_point: 'other' })
    })

    it('matches a listed value whatever its case and separators', () => {
        expect(
            sanitizeProperties('fund_submit', { provider: 'TRANSAK' }),
        ).toEqual({ provider: 'transak' })
        expect(
            sanitizeProperties('swap_blocked', { reason: 'amount-too-low' }),
        ).toEqual({ reason: 'amount_too_low' })
    })

    it('rounds and caps a duration', () => {
        const duration = (value: unknown) =>
            sanitizeProperties('fund_quote', { duration_s: value })

        expect(duration(1.6)).toEqual({ duration_s: 2 })
        expect(duration(999_999)).toEqual({ duration_s: MAX_DURATION_SECONDS })
        expect(duration(-1)).toEqual({})
        expect(duration('12')).toEqual({})
    })

    it('sends a flag as text, which every platform keeps', () => {
        expect(
            sanitizeProperties('card_active', { is_delayed: false }),
        ).toEqual({ is_delayed: 'false' })
        expect(
            sanitizeProperties('card_active', { is_delayed: 'yes' }),
        ).toEqual({})
    })
})
