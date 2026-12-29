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
    isRemovalLost: false,
    check: vi.fn(),
    forget: vi.fn(),
}))

vi.mock('../key-value-file-integrity', () => ({
    DEFAULT_MMKV_ID: 'mmkv.default',
    checkKeyValueFile: (id: string, isRemembered: boolean) => {
        mocks.check(id, isRemembered)
        return mocks.integrity
    },
    forgetKeyValueFileDamage: (id: string) =>
        mocks.forget(id, mocks.file.has('kms-provisional-seeds')),
    reportKeyValueFileIntegrity: () => {},
}))

vi.mock('react-native-mmkv', () => ({
    createMMKV: () => ({
        getString: (key: string) => mocks.file.get(key),
        remove: (key: string) => {
            if (!mocks.isRemovalLost) mocks.file.delete(key)
        },
    }),
}))

import { RNKeyValueStorageService } from '../key-value-storage'

const MARKS_KEY = 'kms-provisional-seeds'

describe('RNKeyValueStorageService provisional seed marks', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.isRemovalLost = false
        mocks.file.clear()
        mocks.file.set(MARKS_KEY, '["seed-1"]')
        mocks.file.set('accounts-store', '{}')
    })

    it.each<KeyValueFileIntegrity>(['preserved', 'unpreserved', 'unchecked'])(
        'drops the marks unless the file is known to be good (%s)',
        integrity => {
            mocks.integrity = integrity

            const storage = new RNKeyValueStorageService()

            expect(storage.getItem(MARKS_KEY)).toBeNull()
            expect(storage.getItem('accounts-store')).toBe('{}')
        },
    )

    it.each<KeyValueFileIntegrity>(['intact', 'absent'])(
        'keeps the marks of a file that is %s',
        integrity => {
            mocks.integrity = integrity

            const storage = new RNKeyValueStorageService()

            expect(storage.getItem(MARKS_KEY)).toBe('["seed-1"]')
            expect(mocks.forget).not.toHaveBeenCalled()
        },
    )

    it('has the damage remembered for the launches after this one', () => {
        new RNKeyValueStorageService()

        expect(mocks.check).toHaveBeenCalledExactlyOnceWith(
            'mmkv.default',
            true,
        )
    })

    it('forgets the damage only once the marks are gone', () => {
        mocks.integrity = 'preserved'

        new RNKeyValueStorageService()

        expect(mocks.forget).toHaveBeenCalledExactlyOnceWith(
            'mmkv.default',
            false,
        )
    })

    it('keeps the damage note while the marks are still there', () => {
        mocks.integrity = 'preserved'
        mocks.isRemovalLost = true

        new RNKeyValueStorageService()

        expect(mocks.forget).not.toHaveBeenCalled()
    })
})
