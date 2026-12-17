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
import { algorandAddressCodec } from '@perawallet/wallet-core-chain-algorand/accounts'

vi.mock('react-native', () => ({ LogBox: { ignoreAllLogs: vi.fn() } }))
vi.mock('@perawallet/wallet-core-transactions', () => ({
    upsertTransactions: vi.fn(),
    deleteTransactionsForAccount: vi.fn(),
}))
vi.mock('@routes/navigationRef', () => ({ navigationRef: {} }))
vi.mock('@modules/bottom-sheet', () => ({ useBottomSheetStore: {} }))

import { CONTACT_ADDRESS, LOOK_ALIKE_ADDRESS } from '../useE2eFixtureDeeplink'

describe('the E2E look-alike address', () => {
    it('is a valid address, not the contact itself', () => {
        expect(algorandAddressCodec.isValid(LOOK_ALIKE_ADDRESS)).toBe(true)
        expect(LOOK_ALIKE_ADDRESS).not.toBe(CONTACT_ADDRESS)
    })

    it('resembles the fixture contact', () => {
        expect(
            algorandAddressCodec.resembles(LOOK_ALIKE_ADDRESS, CONTACT_ADDRESS),
        ).toBe(true)
    })

    it('shares its first 16 and last 5 characters, so a raised remote-config threshold up to 5 still warns', () => {
        expect(LOOK_ALIKE_ADDRESS.slice(0, 16)).toBe(
            CONTACT_ADDRESS.slice(0, 16),
        )
        expect(LOOK_ALIKE_ADDRESS.slice(-5)).toBe(CONTACT_ADDRESS.slice(-5))
    })
})
