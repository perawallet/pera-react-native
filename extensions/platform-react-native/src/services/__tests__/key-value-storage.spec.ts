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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { KeyValueFileIntegrity } from '../key-value-file-integrity'

const mocks = vi.hoisted(() => ({
    integrity: 'intact' as string,
    file: new Map<string, string>(),
}))

vi.mock('../key-value-file-integrity', () => ({
    DEFAULT_MMKV_ID: 'mmkv.default',
    checkKeyValueFile: () => mocks.integrity,
    reportKeyValueFileIntegrity: () => {},
}))

vi.mock('react-native-mmkv', () => ({
    createMMKV: () => ({
        getString: (key: string) => mocks.file.get(key),
        remove: (key: string) => void mocks.file.delete(key),
    }),
}))

import { RNKeyValueStorageService } from '../key-value-storage'

const MARKS_KEY = 'kms-provisional-seeds'

describe('RNKeyValueStorageService provisional seed marks', () => {
    beforeEach(() => {
        mocks.file.clear()
        mocks.file.set(MARKS_KEY, '["seed-1"]')
        mocks.file.set('accounts-store', '{}')
    })

    it.each<KeyValueFileIntegrity>(['preserved', 'unpreserved'])(
        'drops the marks after MMKV recovers a damaged file (%s)',
        integrity => {
            mocks.integrity = integrity

            const storage = new RNKeyValueStorageService()

            expect(storage.getItem(MARKS_KEY)).toBeNull()
            expect(storage.getItem('accounts-store')).toBe('{}')
        },
    )

    it.each<KeyValueFileIntegrity>(['intact', 'absent', 'unchecked'])(
        'keeps the marks of a file that is %s',
        integrity => {
            mocks.integrity = integrity

            const storage = new RNKeyValueStorageService()

            expect(storage.getItem(MARKS_KEY)).toBe('["seed-1"]')
        },
    )
})
