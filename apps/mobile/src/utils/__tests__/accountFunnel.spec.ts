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
import {
    setLateResultsAllowed,
    useLateResultsStore,
} from '@perawallet/wallet-core-device'
import {
    DuplicateAccountError,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'

const { track, stored } = vi.hoisted(() => ({
    track: vi.fn(),
    stored: { accounts: [] as unknown[] },
}))

vi.mock('@perawallet/wallet-core-device', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-device')),
    track,
}))
vi.mock('@perawallet/wallet-core-accounts', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-accounts')),
    getAllAccounts: () => stored.accounts,
}))

import { CloudBackupRestoreError } from '@perawallet/wallet-core-backup'
import { InvalidMnemonicError } from '@perawallet/wallet-core-kms'
import { registerAlgorandAccountsAdapter } from '@test-utils/algorandAccountsAdapter'
import { accountFunnel, createMethodOf } from '../accountFunnel'

const accountOf = (
    id: string,
    kind: 'local' | 'watch' | 'multisig',
): WalletAccount =>
    ({
        id,
        name: 'My savings',
        custody: { kind },
        chains: { algorand: { address: 'ADDRESS' } },
    }) as unknown as WalletAccount

const local = accountOf('1', 'local')
const second = accountOf('2', 'local')
const watch = accountOf('3', 'watch')

const add = (
    before: WalletAccount[],
    after: WalletAccount[],
    method: Parameters<typeof accountFunnel.added>[0] = 'create',
) => {
    stored.accounts = after
    accountFunnel.added(method, 'algorand', before)
}
const named = (name: string) =>
    track.mock.calls.filter(([event]) => event === name)

describe('accountFunnel', () => {
    beforeEach(() => {
        useLateResultsStore.getState().resetState()
        setLateResultsAllowed(true)
        track.mockClear()
    })

    it('reports nothing for an import that outlived its consent', () => {
        accountFunnel.started('cloud_restore')
        setLateResultsAllowed(false)
        setLateResultsAllowed(true)
        track.mockClear()

        add([], [local], 'cloud_restore')
        accountFunnel.failed('cloud_restore', new Error('x'))
        expect(track).not.toHaveBeenCalled()

        accountFunnel.started('cloud_restore')
        add([], [local], 'cloud_restore')
        expect(named('account_add')).toHaveLength(1)
    })

    it('tells the first account from later ones, and names neither', () => {
        add([], [local])
        add([local], [local, second], 'import_phrase')

        expect(track.mock.calls).toEqual([
            [
                'account_add',
                { method: 'create', chain_id: 'algorand', is_first: true },
            ],
            [
                'account_add',
                {
                    method: 'import_phrase',
                    chain_id: 'algorand',
                    is_first: false,
                },
            ],
        ])
    })

    it('reports nothing when the save added no account', () => {
        add([local], [local], 'import_backup')

        expect(track).not.toHaveBeenCalled()
    })

    it('reports a new wallet as funded once', () => {
        add([], [local])
        accountFunnel.balanceSeen('base')
        accountFunnel.balanceSeen('algorand')

        expect(named('wallet_funded')).toEqual([
            ['wallet_funded', { method: 'create', chain_id: 'base' }],
        ])
    })

    it('never reports a wallet that was there before', () => {
        accountFunnel.balanceSeen('algorand')
        add([local], [local, second])
        accountFunnel.balanceSeen('algorand')

        expect(named('wallet_funded')).toHaveLength(0)
    })

    it.each(['watch', 'import_rekeyed', 'import_shared'] as const)(
        'does not wait for funds on an account added by %s',
        method => {
            add([], [watch], method)
            accountFunnel.balanceSeen('algorand')

            expect(named('wallet_funded')).toHaveLength(0)
        },
    )

    it('counts the first account with a key after a watched one', () => {
        add([watch], [watch, local])
        accountFunnel.balanceSeen('algorand')

        expect(named('wallet_funded')).toHaveLength(1)
    })

    it('counts a watched account that got its key, in a list as long as before', () => {
        add([watch], [{ ...watch, custody: local.custody }], 'hardware')
        accountFunnel.balanceSeen('algorand')

        expect(named('account_add')).toHaveLength(1)
        expect(named('wallet_funded')).toHaveLength(1)
    })

    it('waits for funds on the first key added to a wallet with a shared account', () => {
        const shared = accountOf('4', 'multisig')
        add([shared], [shared, local])
        accountFunnel.balanceSeen('algorand')

        expect(named('wallet_funded')).toHaveLength(1)
    })

    it('tells a quantum account from a standard one', () => {
        registerAlgorandAccountsAdapter()
        const standard = {
            ...local,
            custody: { kind: 'local', seed: null },
        } as unknown as WalletAccount
        const quantum = {
            ...local,
            custody: { kind: 'local', seed: 'quantum' },
        } as WalletAccount

        expect([
            createMethodOf(standard, 'algorand'),
            createMethodOf(quantum, 'algorand'),
        ]).toEqual(['create', 'create_quantum'])
    })

    it('forgets the wallet when consent is withdrawn, as a wipe does', () => {
        add([], [local])
        setLateResultsAllowed(false)
        setLateResultsAllowed(true)
        accountFunnel.balanceSeen('algorand')

        expect(named('wallet_funded')).toHaveLength(0)
    })

    it('keeps only how the wallet was made', () => {
        add([], [local])

        expect(useLateResultsStore.getState().results).toEqual({
            wallet_funded: {
                properties: { method: 'create' },
                startedAt: expect.any(Number),
            },
        })
    })

    it.each([
        ['invalid', new InvalidMnemonicError('BIP39', 'checksum')],
        ['invalid', new CloudBackupRestoreError('INVALID_CREDENTIALS')],
        [
            'network',
            new CloudBackupRestoreError(
                'UNKNOWN',
                new TypeError('Network request failed'),
            ),
        ],
    ])('reads %s from the error a flow wraps or throws', (reason, error) => {
        accountFunnel.started('cloud_restore')
        track.mockClear()
        accountFunnel.failed('cloud_restore', error)

        expect(track).toHaveBeenCalledExactlyOnceWith('onboarding_fail', {
            method: 'cloud_restore',
            reason,
        })
    })

    it('reports why adding an account failed, never the error itself', () => {
        accountFunnel.failed(
            'import_phrase',
            Object.create(DuplicateAccountError.prototype),
        )
        accountFunnel.failed('import_web', new Error('ADDRESS'))
        accountFunnel.failed('import_web', new Error('ADDRESS'), 'invalid')

        expect(track.mock.calls).toEqual([
            [
                'onboarding_fail',
                { method: 'import_phrase', reason: 'duplicate' },
            ],
            ['onboarding_fail', { method: 'import_web', reason: 'unknown' }],
            ['onboarding_fail', { method: 'import_web', reason: 'invalid' }],
        ])
    })
})
