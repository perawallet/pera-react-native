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

import { z } from 'zod'
import {
    WALLET_MODES,
    type WalletMode,
} from '@perawallet/wallet-core-chain-contract'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { logger, toError, type Nullable } from '@perawallet/wallet-core-shared'
import type { SavedIntegrityToken } from '../models'

const itemName = (deployment: WalletMode): string =>
    `pera.integrityToken.${deployment}`

const savedIntegrityTokenSchema = z.object({
    integrityToken: z.string().min(1),
    expiresAt: z.string(),
    deviceInstallationId: z.string(),
})

export const readSavedIntegrityToken = async (
    deployment: WalletMode,
): Promise<Nullable<SavedIntegrityToken>> => {
    try {
        const bytes = await getProvider().secureItem.read(itemName(deployment))
        if (!bytes) return null
        const parsed = savedIntegrityTokenSchema.safeParse(
            JSON.parse(new TextDecoder().decode(bytes)),
        )
        return parsed.success ? parsed.data : null
    } catch {
        // No error detail: a JSON parse error quotes the text it choked on.
        logger.warn('Saved integrity token could not be read', { deployment })
        return null
    }
}

export const saveIntegrityToken = async (
    deployment: WalletMode,
    token: SavedIntegrityToken,
): Promise<void> => {
    try {
        await getProvider().secureItem.write(
            itemName(deployment),
            new TextEncoder().encode(JSON.stringify(token)),
        )
    } catch (error) {
        logger.warn('Integrity token could not be saved', {
            deployment,
            error: toError(error).message,
        })
    }
}

export const removeSavedIntegrityTokens = async (
    deployments: readonly WalletMode[] = WALLET_MODES,
): Promise<void> => {
    await Promise.all(
        deployments.map(async deployment => {
            try {
                await getProvider().secureItem.remove(itemName(deployment))
            } catch (error) {
                logger.warn('Saved integrity token could not be removed', {
                    deployment,
                    error: toError(error).message,
                })
            }
        }),
    )
}
