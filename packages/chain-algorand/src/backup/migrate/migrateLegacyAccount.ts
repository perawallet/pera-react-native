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
import {
    isRead,
    logger,
    truncateAlgorandAddress,
} from '@perawallet/wallet-core-shared'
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

    if (account.type === 'watch') return imported(addWatchAccount(account))
    if (account.joint !== null)
        return imported(addKeylessAccountToStore(buildMultiSigAccount(account)))
    if (account.ledger !== null)
        return imported(addKeylessAccountToStore(buildLedgerAccount(account)))
    if (account.hdSeedId !== null) return imported(await migrateHdAccount(args))
    if (hasSecretKey(account)) return imported(await migrateAlgo25Account(args))

    return {
        account: migrateAccountWithoutSigningMaterial(account),
        isDowngradedToWatch: true,
    }
}

const hasSecretKey = (account: LegacyAccount): boolean =>
    isRead(account.secretKey) && account.secretKey.value.length > 0

const imported = (account: WalletAccount): MigratedAccount => ({
    account,
    isDowngradedToWatch: false,
})

const migrateAccountWithoutSigningMaterial = (
    account: LegacyAccount,
): WalletAccount => {
    logger.debug('Legacy account has no signing material; migrating as watch', {
        detail: buildUnroutableAccountError(account),
    })
    return addWatchAccount(account)
}

const addWatchAccount = (account: LegacyAccount): WalletAccount => {
    const added = addKeylessAccountToStore(buildWatchAccount(account))
    recordLegacyAuthority(account)
    return added
}

export const isKeylessLegacyAccount = (account: LegacyAccount): boolean =>
    account.type === 'watch' ||
    account.joint !== null ||
    account.ledger !== null

export type LegacyAccountRoute =
    | 'watch'
    | 'joint'
    | 'ledger'
    | 'hd'
    | 'algo25'
    | 'unroutable'

export const classifyLegacyAccountRoute = (
    account: LegacyAccount,
): LegacyAccountRoute => {
    if (account.type === 'watch') return 'watch'
    if (account.joint !== null) return 'joint'
    if (account.ledger !== null) return 'ledger'
    if (account.hdSeedId !== null) return 'hd'
    if (hasSecretKey(account)) return 'algo25'
    return 'unroutable'
}

const buildUnroutableAccountError = (account: LegacyAccount): string =>
    `Cannot migrate ${truncateAlgorandAddress(account.address)}: type=${account.type}, ` +
    `secretKey=${describeLegacySecretRead(account.secretKey)}, ` +
    `hdSeedId=${account.hdSeedId ?? 'null'}, ` +
    `ledger=${account.ledger ? 'set' : 'null'}, ` +
    `joint=${account.joint ? 'set' : 'null'}`
