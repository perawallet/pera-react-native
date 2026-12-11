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

import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import { logger, truncateAlgorandAddress } from '@perawallet/wallet-core-shared'
import {
    describeLegacySecretRead,
    type LegacyAccount,
} from '@perawallet/wallet-extension-platform'
import { addKeylessAccountToStore } from '@perawallet/wallet-core-migrate'
import {
    buildLedgerAccount,
    buildMultiSigAccount,
    buildWatchAccount,
    recordLegacyAuthority,
} from './buildKeylessAccount'
import { migrateAlgo25Account } from './migrateAlgo25Account'
import { migrateHdAccount } from './migrateHdAccount'
import type {
    MigratedAccount,
    MigrateAccountArgs,
} from '@perawallet/wallet-core-migrate'

export const migrateLegacyAccount = async (
    args: MigrateAccountArgs,
): Promise<MigratedAccount> => {
    const { account } = args

    switch (classifyLegacyAccountRoute(account)) {
        case 'watch': {
            return imported(addWatchAccount(account))
        }
        case 'joint': {
            return imported(
                addKeylessAccountToStore(buildMultiSigAccount(account)),
            )
        }
        case 'ledger': {
            return imported(
                addKeylessAccountToStore(buildLedgerAccount(account)),
            )
        }
        case 'hd': {
            return imported(await migrateHdAccount(args))
        }
        case 'algo25': {
            return imported(await migrateAlgo25Account(args))
        }
        case 'keyless':
        case 'absent-key': {
            logger.debug('Legacy account held no key; migrating as watch', {
                detail: buildKeylessAccountDetail(account),
            })
            return {
                account: addWatchAccount(account),
                isDowngradedToWatch: true,
            }
        }
    }
}

const imported = (account: WalletAccount): MigratedAccount => ({
    account,
    isDowngradedToWatch: false,
})

const addWatchAccount = (account: LegacyAccount): WalletAccount => {
    const added = addKeylessAccountToStore(buildWatchAccount(account))
    recordLegacyAuthority(account)
    return added
}

export const isKeylessLegacyAccount = (account: LegacyAccount): boolean => {
    const route = classifyLegacyAccountRoute(account)
    return route !== 'hd' && route !== 'algo25' && route !== 'absent-key'
}

export type LegacyAccountRoute =
    | 'watch'
    | 'joint'
    | 'ledger'
    | 'hd'
    | 'algo25'
    | 'keyless'
    | 'absent-key'

/**
 * `keyless` is an account Pera 6 held no key for: a rekey whose authority sits
 * elsewhere, or a ledger or joint record that lost its details. `absent-key` is
 * a standard account whose key is genuinely missing (never recovers, so it is
 * carried over as watch-only). Any other unreadable key routes to `algo25`,
 * which throws so the import stays pending and retries.
 */
export const classifyLegacyAccountRoute = (
    account: LegacyAccount,
): LegacyAccountRoute => {
    if (account.type === 'watch') return 'watch'
    if (account.joint !== null) return 'joint'
    if (account.ledger !== null) return 'ledger'
    if (account.hdSeedId !== null) return 'hd'
    if (account.secretKey.status === 'absent') {
        return heldNoKeyInPera6(account) ? 'keyless' : 'absent-key'
    }
    return 'algo25'
}

const heldNoKeyInPera6 = (account: LegacyAccount): boolean =>
    account.authAddress !== null ||
    account.type === 'ledger' ||
    account.type === 'joint' ||
    account.type === 'rekeyed'

const buildKeylessAccountDetail = (account: LegacyAccount): string =>
    `Migrating ${truncateAlgorandAddress(account.address)}: type=${account.type}, ` +
    `secretKey=${describeLegacySecretRead(account.secretKey)}, ` +
    `authAddress=${account.authAddress ? 'set' : 'null'}`
