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

import { Decimal } from './decimal-config'

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
    if (typeof value !== 'object' || value === null) return false
    const prototype: unknown = Object.getPrototypeOf(value)
    return prototype === Object.prototype || prototype === null
}

/**
 * A query's `structuralSharing` for rows that hold `Decimal`s. TanStack's own
 * reuses only plain objects and arrays, so one `Decimal` in a row gives that
 * row a new identity on every read, equal or not.
 */
export const shareEqualDecimals = (
    previous: unknown,
    next: unknown,
): unknown => {
    if (Object.is(previous, next)) return previous
    if (Decimal.isDecimal(previous) && Decimal.isDecimal(next)) {
        return previous.equals(next) ? previous : next
    }
    if (Array.isArray(previous) && Array.isArray(next)) {
        const shared = next.map((item, index) =>
            shareEqualDecimals(previous[index], item),
        )
        return shared.length === previous.length &&
            shared.every((item, index) => Object.is(item, previous[index]))
            ? previous
            : shared
    }
    if (!isPlainObject(previous) || !isPlainObject(next)) return next

    const keys = Object.keys(next)
    const shared: Record<string, unknown> = {}
    let isSame = keys.length === Object.keys(previous).length
    for (const key of keys) {
        shared[key] = shareEqualDecimals(previous[key], next[key])
        isSame &&= key in previous && Object.is(shared[key], previous[key])
    }
    return isSame ? previous : shared
}
