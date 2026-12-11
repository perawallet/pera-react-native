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
import {
    readAbsent,
    readFailed,
    readValue,
} from '@perawallet/wallet-core-shared'
import { LegacyKeyUnreadError, unreadLegacyKeyReason } from '../legacyKeyUnread'

describe('unreadLegacyKeyReason', () => {
    it('keeps the reason of a failed read', () => {
        expect(unreadLegacyKeyReason(readFailed('locked'))).toBe('locked')
    })

    it('reports an absent key as unknown', () => {
        expect(unreadLegacyKeyReason(readAbsent())).toBe('unknown')
    })

    it('reports an empty value as corrupt', () => {
        expect(unreadLegacyKeyReason(readValue(new Uint8Array(0)))).toBe(
            'corrupt',
        )
    })
})

describe('LegacyKeyUnreadError', () => {
    it('keeps its name and reason, and carries no key bytes in its message', () => {
        const error = new LegacyKeyUnreadError('undecryptable')

        expect(error.name).toBe('LegacyKeyUnreadError')
        expect(error.reason).toBe('undecryptable')
        expect(error.message).toBe(
            'Pera 6 key could not be read: undecryptable',
        )
    })
})
