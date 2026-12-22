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

/* oxlint-disable no-console -- write failures go straight to Sentry; this line is that report's fallback when Sentry is off, and the shared logger would report them twice */

import * as Sentry from '@sentry/browser'
import type { KeyValueStorageService } from '@perawallet/wallet-extension-platform'
import type { Nullable } from '@perawallet/wallet-core-shared'

// Namespaces app KV entries apart from other extension storage (device id,
// dapp permissions, vault) sharing chrome.storage.local.
export const KV_PREFIX = 'kv:'

/**
 * The KeyValueStorageService surface is synchronous (MMKV-shaped), so a write
 * can only be fired and forgotten. Left unhandled that is silent data loss:
 * the in-memory cache keeps serving the value for the rest of the session and
 * nothing reaches disk, so the loss only shows up after a restart.
 *
 * Reports the key but NEVER the value — the persisted TanStack Query cache
 * lives under this prefix and its contents are not safe to ship to telemetry.
 */
const reportStorageFailure = (
    operation: 'get' | 'set' | 'remove',
    key: string,
    error: unknown,
): void => {
    const message = `chrome.storage.local ${operation} failed for kv:${key}`
    console.error(`[pera] ${message}`, error)
    // No-ops when Sentry has not been initialized (dev builds, missing DSN),
    // which is why the console line above is unconditional.
    Sentry.captureException(
        error instanceof Error
            ? error
            : new Error(`${message}: ${String(error)}`),
    )
}

type OwnWrite = { value: Nullable<string> }

/**
 * KeyValueStorageService backed by chrome.storage.local behind a synchronous
 * in-memory cache. `hydrate()` must complete before any sync read/write —
 * the web bootstrap awaits it before mounting the app. Writes go through to
 * chrome.storage.local; `chrome.storage.onChanged` keeps concurrently open
 * extension contexts (popup + approval window) coherent.
 */
export class ChromeKeyValueStorageService implements KeyValueStorageService {
    private cache: Nullable<Map<string, string>> = null
    // Own writes Chrome has not finished, oldest first.
    private readonly unfinishedWrites = new Map<string, OwnWrite[]>()
    private readonly overtakenKeys = new Set<string>()
    private readonly externalChangeListeners = new Set<(key: string) => void>()

    async hydrate(): Promise<void> {
        if (this.cache !== null) return
        const all = await chrome.storage.local.get(null)
        this.cache = new Map(
            Object.entries(all)
                .filter(([key]) => key.startsWith(KV_PREFIX))
                .map(([key, value]) => [
                    key.slice(KV_PREFIX.length),
                    String(value),
                ]),
        )
        chrome.storage.onChanged.addListener((changes, areaName) => {
            if (areaName !== 'local' || !this.cache) return
            for (const [key, change] of Object.entries(changes)) {
                if (!key.startsWith(KV_PREFIX)) continue
                this.applyChange(
                    key.slice(KV_PREFIX.length),
                    change.newValue === undefined
                        ? null
                        : String(change.newValue),
                )
            }
        })
    }

    /**
     * Calls `listener` with each key another extension context changed, once
     * the new value is readable here. Own writes are never reported.
     */
    onExternalChange(listener: (key: string) => void): () => void {
        this.externalChangeListeners.add(listener)
        return () => {
            this.externalChangeListeners.delete(listener)
        }
    }

    // Chrome also reports this context's own writes, in storage order and
    // before each write's promise settles. Applying one while a newer own write
    // is under way would roll the cache back.
    private applyChange(key: string, value: Nullable<string>): void {
        const writes = this.unfinishedWrites.get(key) ?? []
        const echoIndex = writes.findIndex(write => write.value === value)
        if (echoIndex !== -1) {
            writes.splice(0, echoIndex + 1)
            return
        }
        if (writes.length > 0) {
            this.overtakenKeys.add(key)
            return
        }
        this.adopt(key, value)
    }

    private adopt(key: string, value: Nullable<string>): void {
        const cache = this.ensureCache()
        if ((cache.get(key) ?? null) === value) return
        if (value === null) {
            cache.delete(key)
        } else {
            cache.set(key, value)
        }
        this.externalChangeListeners.forEach(listener => listener(key))
    }

    private trackWrite(
        key: string,
        value: Nullable<string>,
        operation: 'set' | 'remove',
        write: () => Promise<void>,
    ): void {
        const own: OwnWrite = { value }
        const writes = this.unfinishedWrites.get(key) ?? []
        this.unfinishedWrites.set(key, writes)
        writes.push(own)
        void write()
            .catch(error => reportStorageFailure(operation, key, error))
            .then(() => {
                const index = writes.indexOf(own)
                if (index !== -1) writes.splice(index, 1)
                if (writes.length > 0 || !this.overtakenKeys.delete(key)) return
                return this.rereadKey(key)
            })
    }

    // A foreign change arrived during an own write that Chrome never echoed (it
    // changed nothing), so only storage knows which of the two came last.
    private async rereadKey(key: string): Promise<void> {
        const storageKey = KV_PREFIX + key
        try {
            const stored = await chrome.storage.local.get(storageKey)
            const value = stored[storageKey]
            this.applyChange(key, value === undefined ? null : String(value))
        } catch (error) {
            reportStorageFailure('get', key, error)
        }
    }

    private ensureCache(): Map<string, string> {
        if (!this.cache) {
            throw new Error(
                'ChromeKeyValueStorageService used before hydrate() resolved. ' +
                    'Await hydratePlatform() during bootstrap.',
            )
        }
        return this.cache
    }

    getItem(key: string): Nullable<string> {
        return this.ensureCache().get(key) ?? null
    }

    setItem(key: string, value: string): void {
        this.ensureCache().set(key, value)
        this.trackWrite(key, value, 'set', () =>
            chrome.storage.local.set({ [KV_PREFIX + key]: value }),
        )
    }

    removeItem(key: string): void {
        this.ensureCache().delete(key)
        this.trackWrite(key, null, 'remove', () =>
            chrome.storage.local.remove(KV_PREFIX + key),
        )
    }

    setJSON<T>(key: string, value: T): void {
        this.setItem(key, JSON.stringify(value))
    }

    getJSON<T>(key: string): Nullable<T> {
        const raw = this.getItem(key)
        if (raw === null) return null
        try {
            return JSON.parse(raw) as T
        } catch {
            return null
        }
    }

    getAllKeys(): string[] {
        return [...this.ensureCache().keys()]
    }
}
