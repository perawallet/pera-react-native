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

import type { MigrationChainAdapter } from '@perawallet/wallet-core-migrate'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import { seedFixtureAuthority } from '../authorities'
import { FIXTURE_CHAIN_ID } from '../chain'
import type { Complete } from '../complete'

const SINGLE_KEY_WORDS = 25
const WORDLIST_SIZE = 2048

// The fixture's 25-word phrase: the key's first 24 bytes and a checksum.
const mnemonicIndicesOf = (secretKey: Uint8Array): Uint16Array => {
    const indices = new Uint16Array(SINGLE_KEY_WORDS)
    indices.set(secretKey.subarray(0, SINGLE_KEY_WORDS - 1))
    const sum = indices.reduce((total, index) => total + index, 0)
    indices[SINGLE_KEY_WORDS - 1] =
        (WORDLIST_SIZE - (sum % WORDLIST_SIZE)) % WORDLIST_SIZE
    return indices
}

type LegacyAccount = Parameters<
    MigrationChainAdapter['migrateAccount']
>[0]['account']

const watchAccount = ({ address, name }: LegacyAccount): WalletAccount => ({
    id: `fx-${address}`,
    name: name || address,
    custody: { kind: 'watch' },
    chains: { [FIXTURE_CHAIN_ID]: { address } },
})

const migrateAccount: MigrationChainAdapter['migrateAccount'] = async ({
    account,
    importAccount,
}) => {
    if (account.secretKey.status !== 'read') {
        return {
            account: watchAccount(account),
            isDowngradedToWatch: account.type !== 'watch',
        }
    }
    const mnemonicIndices = mnemonicIndicesOf(account.secretKey.value)
    try {
        const imported = await importAccount({ mnemonicIndices, seed: null })
        if (Array.isArray(imported) || !('custody' in imported)) {
            throw new Error('A fixturehex key imports as one account')
        }
        return { account: imported, isDowngradedToWatch: false }
    } finally {
        mnemonicIndices.fill(0)
    }
}

export const fixtureMigrationAdapter: Complete<MigrationChainAdapter> = {
    chainId: FIXTURE_CHAIN_ID,
    migrateAccount,
    isKeylessAccount: account => account.type === 'watch',
    classifyAccountRoute: account => `fixturehex-${account.type}`,
    recordLegacyAuthority: async account => {
        if (account.authAddress) {
            seedFixtureAuthority(account.address, account.authAddress)
        }
    },
    // The fixture can't unseal what it stored, so it never proves a secret.
    legacySecretProof: (copy, _signingKeyId) => ({
        kind: copy.kind === 'hd-wallet' ? 'seed' : 'signing-key',
        source: async () => ({ status: 'read', value: copy.bytes }),
        replacement: async () => ({ status: 'absent' }),
    }),
    legacyPreferenceFlags: preferences => ({
        rekeySupport: preferences.rekeySupport,
    }),
}
