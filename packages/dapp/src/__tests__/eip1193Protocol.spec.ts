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

import { describe, expect, it } from 'vitest'
import { eip1193PageTimeoutMs } from '../eip1193Protocol'
import { DAPP_PAGE_TIMEOUT_MS, DAPP_QUEUED_PAGE_TIMEOUT_MS } from '../protocol'

describe('eip1193PageTimeoutMs', () => {
    it.each([
        'eth_sendTransaction',
        'wallet_switchEthereumChain',
        'eth_signTypedData',
    ])('gives the queued method %s the queued backstop', method => {
        expect(eip1193PageTimeoutMs(method)).toBe(DAPP_QUEUED_PAGE_TIMEOUT_MS)
    })

    it('gives every other method the plain backstop', () => {
        expect(eip1193PageTimeoutMs('eth_chainId')).toBe(DAPP_PAGE_TIMEOUT_MS)
    })
})
