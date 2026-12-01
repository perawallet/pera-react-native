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
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { PeraNotification } from '@perawallet/wallet-core-messages'
import { notificationChainOf } from '../notificationChainOf'

const mocks = vi.hoisted(() => ({
    parseDeeplink: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-deeplinks', async importOriginal => ({
    ...(await importOriginal<object>()),
    parseDeeplink: mocks.parseDeeplink,
}))

const account = (...entries: [chainId: string, address: string][]) =>
    ({
        id: 'account',
        chains: Object.fromEntries(
            entries.map(([chainId, address]) => [
                chainId,
                { address, keyPairId: 'key' },
            ]),
        ),
    }) as unknown as WalletAccount

const row = (overrides: Partial<PeraNotification> = {}): PeraNotification => ({
    id: '1',
    accountAddress: null,
    message: null,
    url: null,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
})

describe('notificationChainOf', () => {
    beforeEach(() => {
        mocks.parseDeeplink.mockReset()
        mocks.parseDeeplink.mockReturnValue(null)
    })

    it('takes the chain from the link target first', () => {
        mocks.parseDeeplink.mockReturnValue({
            type: 'TRANSACTION_DETAIL',
            target: { chainId: 'base' },
        })

        const chainId = notificationChainOf(
            row({ url: 'perawallet://x', accountAddress: 'ADDR' }),
            [account(['algorand', 'ADDR'])],
        )

        expect(chainId).toBe('base')
    })

    it('falls back to the one chain the wallet holds the address on', () => {
        const chainId = notificationChainOf(row({ accountAddress: 'ADDR' }), [
            account(['algorand', 'ADDR']),
            account(['ethereum', '0xabc']),
        ])

        expect(chainId).toBe('algorand')
    })

    it('names no chain for an address held on several chains', () => {
        const chainId = notificationChainOf(row({ accountAddress: '0xabc' }), [
            account(['ethereum', '0xabc']),
            account(['base', '0xabc']),
        ])

        expect(chainId).toBeUndefined()
    })

    it('names no chain for one account holding the address on several chains', () => {
        const chainId = notificationChainOf(row({ accountAddress: '0xabc' }), [
            account(['ethereum', '0xabc'], ['base', '0xabc']),
        ])

        expect(chainId).toBeUndefined()
    })

    it('names no chain without a link target or an address', () => {
        expect(notificationChainOf(row(), [account(['algorand', 'A'])])).toBe(
            undefined,
        )
    })

    it('falls back to the address when the link names no chain', () => {
        mocks.parseDeeplink.mockReturnValue({ type: 'HOME' })

        const chainId = notificationChainOf(
            row({ url: 'perawallet://home', accountAddress: 'ADDR' }),
            [account(['algorand', 'ADDR'])],
        )

        expect(chainId).toBe('algorand')
    })
})
