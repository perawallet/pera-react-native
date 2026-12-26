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

import { useHiddenTokensInvalidation } from '@perawallet/wallet-core-accounts'
import { useAppLockFromVault } from '@modules/vault'
import { useBackupSyncLifecycle } from '@modules/cloud-backup'
import { useDatabaseResetNotice } from '@hooks/useDatabaseResetNotice'
import { useDeviceProofLifecycle } from '@hooks/useDeviceProofLifecycle'

// Native runs the backup sync and the device proofs from RootComponent, which
// the web shell replaces. Main surface only (popup or expanded tab): an approval window
// running its own manager would open a second sync and socket beside it.
export const MainSurfaceLifecycle = (): null => {
    useAppLockFromVault()
    useBackupSyncLifecycle()
    useDeviceProofLifecycle({ isEnabled: true })
    useHiddenTokensInvalidation()
    useDatabaseResetNotice()
    return null
}
