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

import { useCallback } from 'react'
import {
    buildAccount,
    DuplicateAccountError,
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { ALGORAND_CHAIN_ID } from '../../chain-id'
import { isValidAlgorandAddress } from '../../blockchain'
import { useImportAlgo25FromSeed } from '../useImportAlgo25FromSeed'
import {
    SecureBackupAccountKind,
    type SecureBackupAccount,
} from '@perawallet/wallet-core-backup'
import { algorandAddressOf } from '../../accounts/vocabulary'

export type UseAsbAccountImportResult = {
    importAccount: (account: SecureBackupAccount) => Promise<WalletAccount>
}

/**
 * Import a single account decrypted from an ARC-35 backup into the wallet.
 *
 * - `single` (algo25): delegates to `useImportAlgo25FromSeed`, which
 *   rebuilds a 25-word mnemonic from the seed and feeds it through the
 *   standard import path. Shared with the Pera Web flow. ARC-35 has no
 *   post-quantum key representation, so no quantum account arrives here.
 * - `watch`: persist directly via the accounts store, mirroring
 *   `useWatchAccountScreen`.
 *
 * Callers loop this for each user-selected account; failures from one row
 * surface to the caller without aborting the others. `DuplicateAccountError`
 * is re-thrown for the caller to bucket separately.
 */
export const useAsbAccountImport = (): UseAsbAccountImportResult => {
    const { importFromSeed } = useImportAlgo25FromSeed()
    const addAccounts = useAccountsStore(state => state.addAccounts)

    const importAccount = useCallback(
        async (account: SecureBackupAccount): Promise<WalletAccount> => {
            if (account.kind === SecureBackupAccountKind.Single) {
                if (!account.privateKey) {
                    throw new Error(
                        'ASB single account missing private_key after parse',
                    )
                }
                return importFromSeed({
                    address: account.address,
                    privateKey: account.privateKey,
                    name: account.name,
                })
            }

            // Watch path: no KMS interaction, just append to the store. The
            // duplicate check reads the live store, since the caller imports
            // accounts in a loop.
            if (!isValidAlgorandAddress(account.address)) {
                throw new Error(`Invalid Algorand address: ${account.address}`)
            }
            const isDuplicate = useAccountsStore
                .getState()
                .accounts.some(a => algorandAddressOf(a) === account.address)
            if (isDuplicate) {
                throw new DuplicateAccountError(account.address)
            }

            const newWatch = buildAccount({
                custody: { kind: 'watch' },
                chainId: ALGORAND_CHAIN_ID,
                chains: { [ALGORAND_CHAIN_ID]: { address: account.address } },
                ...(account.name ? { name: account.name } : {}),
            })

            addAccounts([newWatch])
            return newWatch
        },
        [importFromSeed, addAccounts],
    )

    return { importAccount }
}
