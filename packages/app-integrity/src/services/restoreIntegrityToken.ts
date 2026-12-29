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

import type { WalletMode } from '@perawallet/wallet-core-chain-contract'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    logger,
    withTimeout,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { useAppIntegrityStore } from '../store'
import {
    readSavedIntegrityToken,
    removeSavedIntegrityTokens,
} from './savedIntegrityToken'

/** A saved token closer than this to expiry is used while a new one is minted. */
export const INTEGRITY_RENEWAL_MARGIN_MS = 7 * 24 * 60 * 60 * 1000

export const INTEGRITY_RESTORE_TIMEOUT_MS = 2000

export type IntegrityTokenRestoreResult = 'none' | 'renewable' | 'fresh'

let restored: Nullable<{ deployment: WalletMode; integrityToken: string }> =
    null

const readWithInstallationId = async (deployment: WalletMode) => {
    const saved = await readSavedIntegrityToken(deployment)
    if (!saved) return null
    const installationId =
        await getProvider().deviceInfo.getDeviceInstallationID()
    return { saved, installationId }
}

/** Puts the deployment's saved token in the store, if this installation can still use it. Never rejects. */
export const restoreIntegrityToken = async (
    deployment: WalletMode,
): Promise<IntegrityTokenRestoreResult> => {
    try {
        const found = await withTimeout(
            readWithInstallationId(deployment),
            INTEGRITY_RESTORE_TIMEOUT_MS,
            'Integrity token restore',
        )
        if (!found) return 'none'
        const { integrityToken, expiresAt, deviceInstallationId } = found.saved
        const remainingMs = Date.parse(expiresAt) - Date.now()
        // Negated so an unparseable expiry, NaN, counts as expired.
        if (
            deviceInstallationId !== found.installationId ||
            !(remainingMs > 0)
        ) {
            // Not awaited: boot doesn't wait on a cleanup.
            void removeSavedIntegrityTokens([deployment])
            return 'none'
        }
        useAppIntegrityStore
            .getState()
            .restoreToken({ integrityToken, expiresAt })
        restored = { deployment, integrityToken }
        return remainingMs > INTEGRITY_RENEWAL_MARGIN_MS ? 'fresh' : 'renewable'
    } catch (error) {
        logger.warn('Saved integrity token was not restored', { error })
        return 'none'
    }
}

export const getRestoredTokenDeployment = (): Optional<WalletMode> =>
    restored?.deployment

/**
 * For a token the backend refused. Only a restored one is dropped: dropping one
 * minted this launch would attest, be refused and attest again.
 */
export const dropRestoredIntegrityToken = (): void => {
    const store = useAppIntegrityStore.getState()
    if (!restored || store.integrityToken !== restored.integrityToken) return
    const { deployment } = restored
    restored = null
    store.clearToken()
    void removeSavedIntegrityTokens([deployment])
}
