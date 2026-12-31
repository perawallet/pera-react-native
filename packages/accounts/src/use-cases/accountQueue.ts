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

export type AccountQueue = <T>(key: string, run: () => Promise<T>) => Promise<T>

/**
 * Runs one chain change at a time per account. A probe drops the keys it
 * derived for inactive chains; run beside an enable that derives the same
 * key, it could drop that key before the enable's entry references it.
 */
export const createAccountQueue = (): AccountQueue => {
    const accountQueues = new Map<string, Promise<unknown>>()
    return <T>(key: string, run: () => Promise<T>): Promise<T> => {
        const queued = (accountQueues.get(key) ?? Promise.resolve())
            .catch(() => undefined)
            .then(run)
        accountQueues.set(key, queued)
        void queued
            .catch(() => undefined)
            .finally(() => {
                if (accountQueues.get(key) === queued) {
                    accountQueues.delete(key)
                }
            })
        return queued
    }
}
