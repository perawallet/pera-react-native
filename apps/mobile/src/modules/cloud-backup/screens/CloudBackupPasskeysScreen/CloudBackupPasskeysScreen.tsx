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

import { i18nKey } from '@perawallet/wallet-core-chain-contract'
import { BackupItemList } from '../../components/BackupItemList'
import { useCloudBackupPasskeys } from './useCloudBackupPasskeys'

export const CloudBackupPasskeysScreen = () => {
    const { hasUnsupportedPasskeys, ...list } = useCloudBackupPasskeys()

    // Proving the credentials runs a PBKDF2 per seed, so the first open has a
    // real wait; showing the empty state through it would read as "none". And
    // a device whose credentials all failed the proof does hold passkeys — it
    // just cannot back any of them up, which is a different thing to say.
    return (
        <BackupItemList
            kind='passkey'
            {...list}
            emptyTitleKey={
                hasUnsupportedPasskeys
                    ? i18nKey('cloud_backup.passkeys.unsupported_title')
                    : i18nKey('cloud_backup.passkeys.empty_title')
            }
            emptyBodyKey={
                hasUnsupportedPasskeys
                    ? i18nKey('cloud_backup.passkeys.unsupported_body')
                    : i18nKey('cloud_backup.passkeys.empty_body')
            }
        />
    )
}
