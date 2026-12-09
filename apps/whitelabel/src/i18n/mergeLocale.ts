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

export type LocaleTree = { [key: string]: string | LocaleTree }

const isTree = (value: string | LocaleTree | undefined): value is LocaleTree =>
    typeof value === 'object'

export const mergeLocale = (
    base: LocaleTree,
    override: LocaleTree,
): LocaleTree => {
    const merged: LocaleTree = { ...base }
    for (const [key, value] of Object.entries(override)) {
        const existing = merged[key]
        merged[key] =
            isTree(value) && isTree(existing)
                ? mergeLocale(existing, value)
                : value
    }
    return merged
}

export const findUnknownKeys = (
    base: LocaleTree,
    override: LocaleTree,
    prefix = '',
): string[] =>
    Object.entries(override).flatMap(([key, value]) => {
        const path = prefix + key
        const existing = base[key]
        if (existing === undefined) return [path]
        return isTree(value) && isTree(existing)
            ? findUnknownKeys(existing, value, `${path}.`)
            : []
    })
