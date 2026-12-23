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

const formatterCache = new Map<string, Intl.DateTimeFormat>()

/**
 * `Intl.DateTimeFormat` for `locale` and `options`, built once and reused: the
 * construction is expensive under Hermes, and history rows format a date on
 * every render.
 *
 * A formatter keeps the time zone it was built in, so the offsets of `date`'s
 * year are part of the key and a change of time zone while the app runs is
 * picked up. Winter and summer both count: Paris and Algiers match in one only.
 * Two zones that differ only in when summer time starts still share a formatter
 * until the app restarts.
 */
export const getDateTimeFormatter = (
    date: Date,
    locale: string,
    options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat => {
    const year = date.getFullYear()
    const offsets = [date, new Date(year, 0, 1), new Date(year, 6, 1)].map(d =>
        d.getTimezoneOffset(),
    )
    const key = JSON.stringify([locale, offsets, options])
    let formatter = formatterCache.get(key)
    if (!formatter) {
        formatter = new Intl.DateTimeFormat(locale, options)
        formatterCache.set(key, formatter)
    }
    return formatter
}
