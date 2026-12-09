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
import { assetLabel, statusChipVariant } from '../assets'

describe('assetLabel', () => {
    it('names a network coin by its family', () => {
        expect(assetLabel('algorand-localnet:native')).toBe('ALGO')
        expect(assetLabel('ethereum-localnet:native')).toBe('ETH')
    })

    it('names an ASA by its id', () => {
        expect(assetLabel('algorand-localnet:asa:31566704')).toBe(
            'ASA 31566704',
        )
    })

    it('falls back to the raw id for anything else', () => {
        expect(assetLabel('solana-devnet:native')).toBe('solana-devnet')
        expect(assetLabel('opaque')).toBe('opaque')
    })

    it('colours a transfer status by how it ended', () => {
        expect(statusChipVariant('completed')).toBe('positive')
        expect(statusChipVariant('rejected')).toBe('negative')
        expect(statusChipVariant('queued')).toBe('helper')
    })
})
