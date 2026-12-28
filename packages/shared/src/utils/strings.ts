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

import { toByteArray, fromByteArray } from 'base64-js'
import { Decimal } from './decimal-config'
import { logger } from './logging'
import { isAlgoAssetName } from './algo'
import { getActiveLocale } from './locale'
import { getDateTimeFormatter } from './date-time-formatter'

export const encodeToBase64 = (bytes: Uint8Array) => {
    return fromByteArray(bytes)
}

export const decodeFromBase64 = (base64: string): Uint8Array => {
    return toByteArray(base64)
}

/**
 * Converts a standard base64 string to url-safe base64 (RFC 4648 §5, no
 * padding): `+` → `-`, `/` → `_`, trailing `=` removed.
 */
export const toUrlSafeBase64 = (b64: string): string => {
    // Strip trailing '=' padding with a linear scan rather than a regex:
    // /=+$/ backtracks polynomially on long runs of '=' (ReDoS).
    let end = b64.length
    while (end > 0 && b64.charCodeAt(end - 1) === 0x3d /* '=' */) end--
    return b64.slice(0, end).replace(/\+/g, '-').replace(/\//g, '_')
}

export const hexToBytes = (hex: string): Uint8Array => {
    const bytes = new Uint8Array(hex.length / 2)
    for (let i = 0; i < hex.length; i += 2) {
        bytes[i / 2] = parseInt(hex.substring(i, i + 2), 16)
    }
    return bytes
}

export const bytesToHex = (bytes: Uint8Array): string => {
    return Array.from(bytes)
        .map(b => b.toString(16).padStart(2, '0'))
        .join('')
}

/**
 * UTF-8 byte length of a string (not its `.length`, which counts UTF-16 code
 * units). Use for size caps on untrusted payloads, where the on-the-wire byte
 * count is what matters.
 */
export const utf8ByteLength = (value: string): number =>
    new TextEncoder().encode(value).length

/**
 * Drops a secondary/subtitle label when it duplicates the primary, so identity
 * displays (account/contact/address name + subtitle) never show the same text
 * twice. Returns `undefined` to signal "hide the secondary line".
 */
export const dedupeSecondaryLabel = (
    primary: string,
    secondary: string | null | undefined,
): string | undefined =>
    secondary && secondary !== primary ? secondary : undefined

/**
 * Decode a value that may be a JS number, a string-encoded number, or null.
 *
 * Used at FFI / native-bridge boundaries where 64-bit integers are serialized
 * as strings to dodge the JS `Number.MAX_SAFE_INTEGER` ceiling (~9 × 10^15).
 *
 * @param value     Raw input from the bridge / JSON payload.
 * @param fieldName Caller-supplied label (typically the destination property
 *                  name) surfaced in the warn log when precision would be
 *                  lost, so engineers can grep the exact field.
 * @returns         The parsed number, or `null` if input is null/undefined/
 *                  non-string/empty/non-numeric.
 */
export const decodeLongString = (
    value: unknown,
    fieldName: string = '',
): number | null => {
    if (value == null) return null
    if (typeof value === 'number') return Number.isFinite(value) ? value : null
    if (typeof value !== 'string' || value.length === 0) return null
    const parsed = Number(value)
    if (!Number.isFinite(parsed)) return null
    if (!Number.isSafeInteger(parsed)) {
        const label = fieldName || 'decodeLongString'
        logger.warn(
            'Value exceeds Number.MAX_SAFE_INTEGER; precision will be lost',
            { field: label, value },
        )
    }
    return parsed
}

const currencySymbols: Record<string, string> = {
    USD: '$',
    EUR: '€',
    GBP: '£',
}

// `Intl.NumberFormat` construction is expensive (notably under Hermes), and
// these formatters are called once per rendered row — for a large, fast-
// scrolling asset list that's dozens of constructions per frame, enough to
// block the JS thread and leave FlashList cells blank. The locale and options
// don't change at runtime, so cache one formatter per locale and reuse it.
const decimalFormatterCache = new Map<string, Intl.NumberFormat>()
const getDecimalFormatter = (locale: string): Intl.NumberFormat => {
    let formatter = decimalFormatterCache.get(locale)
    if (!formatter) {
        formatter = Intl.NumberFormat(locale, { style: 'decimal' })
        decimalFormatterCache.set(locale, formatter)
    }
    return formatter
}

// A double holds whole numbers exactly only up to 2^53, and Hermes' formatter
// isn't known to take a BigInt, so a longer number is grouped from its digits.
const formatInteger = (
    digits: string,
    formatter: Intl.NumberFormat,
): string => {
    const value = Number(digits)
    if (!(Math.abs(value) > Number.MAX_SAFE_INTEGER)) {
        return formatter.format(value)
    }
    const separator = formatter.format(1_234_567).charAt(1)
    return digits.replace(/\B(?=(\d{3})+$)/g, separator)
}

export const formatNumber = (
    amount: Decimal,
    precision: number,
    locale: string = getActiveLocale(),
    minPrecision?: number,
) => {
    const decimal = amount.toFixed(Math.max(precision ?? 0, minPrecision ?? 0))

    const parts = decimal.split('.')
    const integer = parts[0]
    const formatter = getDecimalFormatter(locale)
    let formattedInteger = formatInteger(integer, formatter)
    const decimalSeparator = formatter.format(1.1).charAt(1)

    let fraction = parts.length > 1 ? decimalSeparator + parts[1] : ''

    const truncateToPrecision = minPrecision ?? precision
    while (
        fraction.length - 1 > truncateToPrecision &&
        fraction.endsWith('0')
    ) {
        fraction = fraction.substring(0, fraction.length - 1)
    }

    let sign = ''
    if (formattedInteger.startsWith('-') || formattedInteger.startsWith('+')) {
        sign = formattedInteger[0]
        formattedInteger = formattedInteger.substring(1)
    }

    return { sign, integer: formattedInteger, fraction }
}

export const formatRawNumberInput = (
    rawValue: string,
    locale: string = getActiveLocale(),
) => {
    const formatter = getDecimalFormatter(locale)
    const decimalSeparator = formatter.format(1.1).charAt(1)
    const parts = rawValue.split('.')
    const formattedInteger = formatInteger(parts[0] || '0', formatter)
    const fraction = parts.length > 1 ? decimalSeparator + parts[1] : ''
    return `${formattedInteger}${fraction}`
}

export const formatCurrency = (
    value: Decimal | string | number,
    precision: number,
    currency: string,
    locale: string = getActiveLocale(),
    showSymbol: boolean = true,
    minPrecision?: number,
) => {
    const { sign, integer, fraction } = formatNumber(
        new Decimal(value),
        precision,
        locale,
        minPrecision,
    )
    const currencySymbol =
        !showSymbol || isAlgoAssetName(currency)
            ? undefined
            : (currencySymbols[currency] ?? currency)

    //TODO this is pretty limited formatting - it's not very locale specific
    return `${sign}${currencySymbol ? `${currencySymbol} ` : ''}${integer}${fraction.length > 1 ? fraction : ''}`
}

// `value` is an already-computed percentage, not a fraction: `12.34` → `"12.34%"`.
export const formatPercentage = (
    value: Decimal | number,
    precision: number = 2,
): string => {
    return `${new Decimal(value).toFixed(precision)}%`
}

export const formatDatetime = (
    datetime?: string | Date,
    locale: string = getActiveLocale(),
    style: 'short' | 'medium' | 'long' = 'medium',
    part: 'both' | 'date' | 'time' = 'both',
) => {
    if (!datetime) {
        return ''
    }

    let date: number = Date.now()
    if (typeof datetime === 'string') {
        const parts = datetime.split('+')
        date = Date.parse(parts[0]) //TODO: deal with timezones
    } else {
        date = datetime.getTime()
    }

    const options: Intl.DateTimeFormatOptions = {}
    if (part !== 'time') options.dateStyle = style
    if (part !== 'date') options.timeStyle = 'short'

    return getDateTimeFormatter(new Date(date), locale, options).format(date)
}

// Letters and digits only: a word's first UTF-16 unit can be half an emoji,
// which renders as a broken glyph in an icon.
const INITIAL = /[\p{L}\p{N}]/u

export const getInitials = (label: string, maxLetters: number = 2): string =>
    label
        .trim()
        .split(/\s+/)
        .flatMap(word => word.match(INITIAL)?.[0] ?? [])
        .slice(0, maxLetters)
        .join('')
        .toUpperCase() || '?'

export const formatTime = (totalSeconds: number): string => {
    const hours = Math.floor(totalSeconds / 3600)
    const minutes = Math.floor((totalSeconds % 3600) / 60)
    const seconds = totalSeconds % 60

    if (hours > 0) {
        return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
    }
    return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
}

const pluralize = (label: string, time: number) => {
    const ceil = Math.ceil(time)
    if (ceil === 1) {
        if (label === 'month' || label === 'week' || label === 'year') {
            return `last ${label}`
        }
        if (label === 'day') {
            return 'yesterday'
        }
        return `${ceil} ${label} ago`
    }
    return `${ceil} ${label}s ago`
}

//TODO this is a pretty janky implementation = Intl.RelativeTimeFormat wasn't working and I didn't want to import moment just for this
export const formatRelativeTime = (
    datetime: string | Date,
    now: number = Date.now(),
) => {
    let date: number = now
    if (typeof datetime === 'string') {
        const parts = datetime.split('+')
        date = Date.parse(parts[0]) //TODO: deal with timezones
    } else {
        date = datetime.getTime()
    }
    const time = (now - date) / 1000.0 //get seconds

    if (time < 60) {
        //in the last minute
        return 'just now'
    }
    if (time < 60 * 60) {
        //in the last hour
        return pluralize('minute', time / 60)
    }
    if (time < 60 * 60 * 24) {
        return pluralize('hour', time / (60 * 60))
    }
    if (time < 60 * 60 * 24 * 7) {
        return pluralize('day', time / (60 * 60 * 24))
    }
    if (time < 60 * 60 * 24 * 7 * 4) {
        return pluralize('week', time / (60 * 60 * 24 * 7))
    }
    if (time < 60 * 60 * 24 * 7 * 52) {
        return pluralize('month', time / (60 * 60 * 24 * 30))
    }

    return pluralize('year', time / (60 * 60 * 24 * 365))
}
