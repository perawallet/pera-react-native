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

import type { KeyValueStorageService } from '@perawallet/wallet-extension-platform'
import {
    PROVISIONAL_SEEDS_STORAGE_KEY,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import { createMMKV, type MMKV } from 'react-native-mmkv'
import {
    checkKeyValueFile,
    DEFAULT_MMKV_ID,
    forgetKeyValueFileDamage,
    reportKeyValueFileIntegrity,
} from './key-value-file-integrity'

export class RNKeyValueStorageService implements KeyValueStorageService {
    mmkv: MMKV

    constructor() {
        // The check copies a damaged file aside before MMKV opens it, since
        // MMKV rewrites the file in place. What it reads back depends on the
        // file's history (docs/MIGRATIONS.md, Key-value file); the copy doesn't.
        const integrity = checkKeyValueFile(DEFAULT_MMKV_ID, true)
        this.mmkv = createMMKV({
            id: DEFAULT_MMKV_ID,
            recoveryStrategy: 'recover-on-error',
        })
        // Recovery can bring back a provisional mark and lose the account
        // saved after it, and the next pass would delete that account's seed.
        if (integrity !== 'intact' && integrity !== 'absent') {
            this.mmkv.remove(PROVISIONAL_SEEDS_STORAGE_KEY)
        }
        // Only now: a launch killed before this has to see the damage again.
        if (
            integrity === 'preserved' &&
            this.mmkv.getString(PROVISIONAL_SEEDS_STORAGE_KEY) === undefined
        ) {
            forgetKeyValueFileDamage(DEFAULT_MMKV_ID)
        }
        reportKeyValueFileIntegrity(DEFAULT_MMKV_ID, integrity)
    }

    getItem(key: string): Nullable<string> {
        return this.mmkv.getString(key) ?? null
    }

    setItem(key: string, value: string) {
        this.mmkv.set(key, value)
    }

    removeItem(key: string) {
        this.mmkv.remove(key)
    }

    setJSON<T>(key: string, value: T) {
        this.mmkv.set(key, JSON.stringify(value))
    }

    getJSON<T>(key: string): Nullable<T> {
        const v = this.mmkv.getString(key)
        if (!v) return null
        try {
            return JSON.parse(v) as T
        } catch {
            return null
        }
    }

    getAllKeys(): string[] {
        return this.mmkv.getAllKeys()
    }

    trim() {
        this.mmkv.trim()
    }
}
