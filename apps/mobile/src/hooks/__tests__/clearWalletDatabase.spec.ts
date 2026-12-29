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
import { clearWalletDatabase } from '../clearWalletDatabase'

const mockClearDatabase = vi.hoisted(() => vi.fn())
const mockDiscardKeptDatabase = vi.hoisted(() => vi.fn())

vi.mock('@perawallet/wallet-core-database', () => ({
    clearDatabase: mockClearDatabase,
    discardKeptDatabase: mockDiscardKeptDatabase,
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({ database: {} }),
}))

describe('clearWalletDatabase', () => {
    beforeEach(() => {
        vi.resetAllMocks()
    })

    it('is true when the tables and the kept copies are both removed', async () => {
        await expect(clearWalletDatabase()).resolves.toBe(true)
    })

    it('passes the options on to the table clear', async () => {
        const options = { keep: ['kept'], canContinue: () => true }

        await clearWalletDatabase(options)

        expect(mockClearDatabase).toHaveBeenCalledWith(undefined, options)
    })

    it('still discards the kept copies, and is false, when the tables fail', async () => {
        mockClearDatabase.mockRejectedValue(new Error('locked'))

        await expect(clearWalletDatabase()).resolves.toBe(false)

        expect(mockDiscardKeptDatabase).toHaveBeenCalledTimes(1)
    })

    it('is false when only the kept copies cannot be discarded', async () => {
        mockDiscardKeptDatabase.mockRejectedValue(new Error('disk'))

        await expect(clearWalletDatabase()).resolves.toBe(false)
    })

    it('leaves the kept copies once it may not continue', async () => {
        await clearWalletDatabase({ canContinue: () => false })

        expect(mockDiscardKeptDatabase).not.toHaveBeenCalled()
    })
})
