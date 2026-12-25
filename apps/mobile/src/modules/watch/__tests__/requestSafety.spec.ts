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
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { Contact } from '@perawallet/wallet-core-contacts'
import { isRecipientClear } from '../requestSafety'

const mocks = vi.hoisted(() => ({
    listed: vi.fn(),
    poisoning: vi.fn(),
    assess: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    canSignWith: () => true,
    chainAccountOf: (account: WalletAccount) => account.chains.algorand,
}))
vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    getChainDescriptor: () => ({ family: 'algorand' }),
}))
vi.mock('@perawallet/wallet-core-site-safety', () => ({
    assessSiteSafety: vi.fn(),
    findPhishingListedAddresses: mocks.listed,
}))
vi.mock('@perawallet/wallet-core-transactions', () => ({
    assessRequestAddress: mocks.assess,
    assessAddressPoisoning: mocks.poisoning,
}))
vi.mock('@modules/site-safety', () => ({
    signRequestSiteSafetyParams: vi.fn(),
}))

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as ChainScope
const ACCOUNTS = [
    { id: 'a', name: 'Alice', chains: { algorand: { address: 'ALICE' } } },
] as unknown as WalletAccount[]

const CONTACTS = [
    { name: 'Bob', addresses: { algorand: 'BOB' } },
] as unknown as Contact[]

const check = () =>
    isRecipientClear(
        'RECIPIENT',
        { accounts: ACCOUNTS, contacts: CONTACTS },
        SCOPE,
    )

describe('isRecipientClear', () => {
    beforeEach(() => {
        mocks.listed.mockReset().mockResolvedValue([])
        mocks.poisoning.mockReset().mockResolvedValue(null)
        mocks.assess
            .mockReset()
            .mockImplementation(({ isListed }: { isListed: boolean }) => ({
                kind: isListed ? 'listed' : 'clear',
            }))
    })

    it('clears an address no check flags, comparing it with accounts and contacts', async () => {
        await expect(check()).resolves.toBe(true)
        expect(mocks.assess).toHaveBeenCalledWith(
            expect.objectContaining({
                knownAddresses: [
                    { address: 'ALICE', source: 'own-account' },
                    { address: 'BOB', source: 'contact' },
                ],
            }),
        )
    })

    it('refuses a scam-listed address', async () => {
        mocks.listed.mockResolvedValue(['recipient'])
        await expect(check()).resolves.toBe(false)
    })

    it('refuses an address that resembles a past payee', async () => {
        mocks.poisoning.mockResolvedValue({
            kind: 'lookalike',
            similarTo: 'X',
        })
        await expect(check()).resolves.toBe(false)
    })

    it('throws rather than clear an address when the list is unreadable', async () => {
        mocks.listed.mockRejectedValue(new Error('boom'))
        await expect(check()).rejects.toThrow('boom')
    })
})
