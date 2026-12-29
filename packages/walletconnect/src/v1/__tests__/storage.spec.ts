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

import { describe, expect, it, vi } from 'vitest'
import { MemoryKeyValueStorage } from '@perawallet/wallet-extension-platform/test-utils'
import { createStorageAnsweredRequests } from '../answeredRequests'
import { createStorageSessionKeyStore } from '../secrets'
import { clearWalletConnectV1Storage } from '../storage'

vi.mock('@perawallet/wallet-core-kms', () => ({}))

describe('clearWalletConnectV1Storage', () => {
    it('removes the session keys and answered requests of every session, and nothing else', async () => {
        const trim = vi.fn()
        const storage = Object.assign(new MemoryKeyValueStorage(), { trim })
        await createStorageSessionKeyStore(storage).commit('c1', 'deadbeef')
        createStorageAnsweredRequests(() => storage).record('c2', 7)
        storage.setItem('settings-store', '{}')

        clearWalletConnectV1Storage(storage)

        expect(storage.getAllKeys()).toEqual(['settings-store'])
        expect(trim).toHaveBeenCalledOnce()
    })
})
