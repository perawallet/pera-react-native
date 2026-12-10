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

import type { ReactNativeKeyStore } from '@algorandfoundation/react-native-keystore'

export type RebuildableKeystore = {
    /** Stable for the process lifetime; forwards to the current engine. */
    readonly keystore: ReactNativeKeyStore
    /** Builds a fresh engine only if the current one's `ready` rejected; returns whether it did. */
    rebuildIfFailed: () => boolean
}

/**
 * The engine's `ready` is a one-shot closure that every method awaits, so an
 * engine whose initialisation rejected stays dead for the process. Holders
 * keep this facade instead, so a rebuild reaches `provider.key.store` and
 * every `getKeystore()` caller without re-wiring.
 */
export const createRebuildableKeystore = (
    build: () => ReactNativeKeyStore,
): RebuildableKeystore => {
    let current: ReactNativeKeyStore
    let isFailed = false

    const adopt = (): void => {
        const engine = build()
        current = engine
        isFailed = false
        // Attached at build time so the flag is set before any caller's
        // `await keystore.ready` resumes, and the rejection stays handled.
        Promise.resolve(engine.ready).then(undefined, () => {
            if (current === engine) isFailed = true
        })
    }
    adopt()

    const keystore = new Proxy({} as ReactNativeKeyStore, {
        get: (_target, property) => Reflect.get(current, property, current),
        has: (_target, property) => Reflect.has(current, property),
        // Writes land on the current engine so a spy installed on the facade
        // reaches the engine that serves calls; a rebuild discards them.
        set: (_target, property, value) =>
            Reflect.set(current, property, value),
        defineProperty: (_target, property, descriptor) =>
            Reflect.defineProperty(current, property, descriptor),
        deleteProperty: (_target, property) =>
            Reflect.deleteProperty(current, property),
        ownKeys: () => Reflect.ownKeys(current),
        getOwnPropertyDescriptor: (_target, property) => {
            const descriptor = Reflect.getOwnPropertyDescriptor(
                current,
                property,
            )
            // The empty target holds none of these, so a non-configurable
            // descriptor would break the Proxy invariants.
            return descriptor && { ...descriptor, configurable: true }
        },
    })

    return {
        keystore,
        rebuildIfFailed: () => {
            if (!isFailed) return false
            adopt()
            return true
        },
    }
}
