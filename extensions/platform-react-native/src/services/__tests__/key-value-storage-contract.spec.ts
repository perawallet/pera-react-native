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

import { vi } from 'vitest'

vi.mock('expo', () => ({ requireOptionalNativeModule: () => null }))

vi.mock('react-native-mmkv', () => {
    const createMMKV = (): unknown => {
        const map = new Map<string, string>()
        return {
            getString: (k: string) => map.get(k),
            set: (k: string, v: string) => void map.set(k, v),
            remove: (k: string) => void map.delete(k),
            getAllKeys: () => [...map.keys()],
            trim: () => undefined,
        }
    }
    return { createMMKV }
})

import { runKeyValueStorageContract } from '../../../../platform/src/test-utils/key-value-storage-contract'
import { RNKeyValueStorageService } from '../key-value-storage'

runKeyValueStorageContract(
    'RNKeyValueStorageService',
    async () => new RNKeyValueStorageService(),
)
