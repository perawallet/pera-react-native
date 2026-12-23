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

import { logger, type Maybe } from '@perawallet/wallet-core-shared'
import {
    EVENTS,
    MAX_DURATION_SECONDS,
    type AnalyticsEvent,
    type EventProperties,
    type PropertySpec,
} from './catalog'
import { logEvent } from './log'

const normalize = (value: string): string =>
    value.toLowerCase().replaceAll('-', '_')

const sanitizeValue = (
    value: unknown,
    spec: PropertySpec,
): Maybe<string | number> => {
    if (value === null || value === undefined) return undefined
    // The Measurement Protocol takes only text and numbers.
    if (spec === 'boolean') {
        return typeof value === 'boolean' ? String(value) : undefined
    }
    if (spec === 'seconds') {
        return typeof value === 'number' && value >= 0
            ? Math.min(Math.round(value), MAX_DURATION_SECONDS)
            : undefined
    }
    if (typeof value !== 'string') return 'other'
    const wanted = normalize(value)
    return spec.find(listed => normalize(listed) === wanted) ?? 'other'
}

/** Only what the catalog lists leaves here, whatever the caller passed. */
export const sanitizeProperties = (
    event: AnalyticsEvent,
    properties: Readonly<Record<string, unknown>>,
): Record<string, string | number> => {
    const sanitized: Record<string, string | number> = {}
    for (const [key, spec] of Object.entries<PropertySpec>(EVENTS[event])) {
        const value = sanitizeValue(properties[key], spec)
        if (value !== undefined && value !== null) sanitized[key] = value
    }
    return sanitized
}

type PropertiesArgument<Event extends AnalyticsEvent> =
    keyof EventProperties<Event> extends never
        ? []
        : [properties: EventProperties<Event>]

/** The one way to record a product event. */
export const track = <Event extends AnalyticsEvent>(
    event: Event,
    ...[properties]: PropertiesArgument<Event>
): void => {
    try {
        if (typeof event !== 'string' || !Object.hasOwn(EVENTS, event)) return
        logEvent(event, sanitizeProperties(event, properties ?? {}))
    } catch (error) {
        logger.warn('[analytics] Failed to track event', { error })
    }
}
