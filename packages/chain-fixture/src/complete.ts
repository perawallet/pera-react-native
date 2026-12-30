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

/**
 * Every optional member becomes required, so the fixture stops compiling when
 * the contract gains one. Shallow: a nested operation object with optional
 * members takes its own `satisfies Complete<...>`.
 */
export type Complete<T, Omitted extends keyof T = never> = Required<
    Omit<T, Omitted>
>

export type OptionalKey<T> = {
    [K in keyof T]-?: undefined extends T[K] ? K : never
}[keyof T]

/**
 * A copy of `adapter` without those members. Pass the interface as `T`:
 * nothing is optional on the `Complete` type.
 */
export const omitOptional = <T extends object>(
    adapter: T,
    ...keys: OptionalKey<T>[]
): T => {
    const omitted = new Set<PropertyKey>(keys)

    return Object.fromEntries(
        Object.entries(adapter).filter(([key]) => !omitted.has(key)),
    ) as T
}
