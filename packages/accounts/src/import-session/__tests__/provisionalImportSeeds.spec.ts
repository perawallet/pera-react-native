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
import type { PreservedAccountRecord, WalletAccount } from '../../models'
import { AccountsStorageUnavailableError } from '../../errors'

const state = vi.hoisted(() => ({
    keys: [] as {
        id: string
        type?: string
        metadata?: { parentKeyId: string }
    }[],
    accounts: [] as WalletAccount[],
    preserved: [] as PreservedAccountRecord[],
    isTrusted: true,
    provisional: ['seed'] as string[],
}))

vi.mock('@perawallet/wallet-core-kms', () => ({
    clearProvisionalSeed: (id: string) => {
        state.provisional = state.provisional.filter(seed => seed !== id)
    },
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getKeystoreStore: () => ({ state: { keys: state.keys } }),
    isPasskeyCredentialType: (type: unknown) => type === 'hd-derived-p256',
    getProvider: () => ({ keyValueStorage: { getItem: () => null } }),
}))

vi.mock('../../store', async importOriginal => {
    const original =
        await importOriginal<typeof import('../../store/preservedRecords')>()
    return {
        ACCOUNTS_STORE_NAME: 'accounts-store',
        isNamedByPreservedRecord: original.isNamedByPreservedRecord,
        isAccountsStoreTrustedForDeletion: () => state.isTrusted,
        useAccountsStore: {
            getState: () => ({
                accounts: state.accounts,
                preservedRecords: state.preserved,
            }),
        },
    }
})

import {
    discardUnclaimedImportSeed,
    getPasskeyAnchorSeedIds,
    requirePasskeyAnchorSeedIds,
} from '../provisionalImportSeeds'

type Keys = Parameters<typeof getPasskeyAnchorSeedIds>[0]

const localAccount = (keyPairId: string): WalletAccount =>
    ({
        id: 'acc-1',
        name: 'One',
        custody: {
            kind: 'local',
            seed: 'bip39',
            hd: { account: 0, keyIndex: 0 },
        },
        chains: { algorand: { address: 'ADDR', keyPairId } },
    }) as WalletAccount

const preservedNaming = (keyId: string): PreservedAccountRecord => ({
    raw: JSON.stringify({ chains: { algorand: { keyPairId: keyId } } }),
    storedVersion: 6,
    reason: 'undecodable',
})

describe('provisionalImportSeeds', () => {
    const remove = vi.fn(async (_id: string) => {})

    beforeEach(() => {
        remove.mockClear()
        state.keys = [
            { id: 'seed' },
            { id: 'seed/sign', metadata: { parentKeyId: 'seed' } },
        ]
        state.accounts = []
        state.preserved = []
        state.isTrusted = true
        state.provisional = ['seed']
    })

    describe('discardUnclaimedImportSeed', () => {
        it('removes an unclaimed seed and clears its mark', async () => {
            await expect(
                discardUnclaimedImportSeed('seed', remove),
            ).resolves.toBe(true)

            expect(remove).toHaveBeenCalledExactlyOnceWith('seed')
            expect(state.provisional).toEqual([])
        })

        it('removes nothing, keeps the mark and returns false while untrusted', async () => {
            state.isTrusted = false

            await expect(
                discardUnclaimedImportSeed('seed', remove),
            ).resolves.toBe(false)

            expect(remove).not.toHaveBeenCalled()
            expect(state.provisional).toEqual(['seed'])
        })

        it('keeps a seed under a key a preserved record names, and unmarks it', async () => {
            state.preserved = [preservedNaming('seed/sign')]

            await expect(
                discardUnclaimedImportSeed('seed', remove),
            ).resolves.toBe(false)

            expect(remove).not.toHaveBeenCalled()
            expect(state.provisional).toEqual([])
        })

        it('keeps a seed a stored account uses', async () => {
            state.accounts = [localAccount('seed/sign')]

            await discardUnclaimedImportSeed('seed', remove)

            expect(remove).not.toHaveBeenCalled()
        })
    })

    describe('getPasskeyAnchorSeedIds', () => {
        it('is empty while the store is untrusted, even with accounts', () => {
            state.accounts = [localAccount('seed/sign')]
            state.isTrusted = false

            expect(getPasskeyAnchorSeedIds(state.keys as Keys).size).toBe(0)
        })

        it('includes a seed a preserved record names', () => {
            state.preserved = [preservedNaming('seed/sign')]

            expect(
                getPasskeyAnchorSeedIds(state.keys as Keys).has('seed'),
            ).toBe(true)
        })
    })

    describe('requirePasskeyAnchorSeedIds', () => {
        it('throws while the store is untrusted', () => {
            state.isTrusted = false

            expect(() =>
                requirePasskeyAnchorSeedIds(state.keys as Keys),
            ).toThrow(AccountsStorageUnavailableError)
        })

        it('returns the held seeds once trusted', () => {
            state.accounts = [localAccount('seed/sign')]

            expect(
                requirePasskeyAnchorSeedIds(state.keys as Keys).has('seed'),
            ).toBe(true)
        })
    })
})
