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
    requirePasskeyAnchorSeedIds,
    useAccountsStore,
    useImportAccount,
    useUpdateAccount,
} from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { kmsCore, useKMS } from '@perawallet/wallet-core-kms'
import { importCloudBackupAccounts } from '../account-import/importCloudBackupAccounts'
import type { PulledAccount } from '../restore/pullBackupItems'
import type { ImportProgressFn, SyncImportFn } from '../sync/types'
import { restorePasskeyPrfRoots } from './useCloudBackupPasskeyImport'

export type UseCloudBackupImportResult = {
    importAccounts: SyncImportFn
}

export const useCloudBackupImport = (
    scope: ChainScope,
): UseCloudBackupImportResult => {
    const importAccount = useImportAccount(scope)
    const updateAccount = useUpdateAccount()
    const {
        keys,
        hasSeedWithEntropy,
        persistHDMasterKey,
        removeKeyAndChildren,
    } = useKMS({ getPasskeyAnchorSeedIds: requirePasskeyAnchorSeedIds })

    const importAccounts = useCallback(
        (
            accounts: PulledAccount[],
            onProgress?: ImportProgressFn,
            isAborted?: () => boolean,
        ) =>
            importCloudBackupAccounts(
                {
                    scope,
                    store: () => useAccountsStore.getState(),
                    kms: {
                        keyStore: kmsCore,
                        seedKeys: keys,
                        hasSeedWithEntropy,
                        persistHDMasterKey,
                        removeKeyAndChildren,
                    },
                    importAccount,
                    updateAccount,
                    restorePasskeyPrfRoots,
                },
                accounts,
                onProgress,
                isAborted,
            ),
        [
            scope,
            keys,
            hasSeedWithEntropy,
            persistHDMasterKey,
            removeKeyAndChildren,
            importAccount,
            updateAccount,
        ],
    )

    return { importAccounts }
}
