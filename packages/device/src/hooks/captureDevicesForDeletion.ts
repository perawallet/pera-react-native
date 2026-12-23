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

import {
    WALLET_MODES,
    type WalletMode,
} from '@perawallet/wallet-core-chain-contract'
import {
    logger,
    withTimeout,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import { whenRegistrationSettles } from '../registrations/registrationQueue'
import { isDeviceSecretMismatchError, readDeviceSecretHeader } from '../secret'
import { deviceIdForDeployment, useDeviceStore } from '../store'
import { deleteDevice } from './endpoints'

const CAPTURE_LIMIT_MS = 1000
const REGISTRATION_LIMIT_MS = 5000
const DELETE_LIMIT_MS = 5000

const captureSecret = async (
    deployment: WalletMode,
): Promise<Nullable<string>> => {
    try {
        return await withTimeout(
            readDeviceSecretHeader(deployment),
            CAPTURE_LIMIT_MS,
            'Reading the device secret',
        )
    } catch (error) {
        logger.warn('The device will be deleted without its secret', {
            deployment,
            error,
        })
        return null
    }
}

const deleteWithSecret = async (
    deployment: WalletMode,
    id: string,
    secret: Nullable<string>,
): Promise<void> => {
    // A request over the limit goes on: it may still delete the device.
    const send = (deviceSecret: Nullable<string>) =>
        withTimeout(
            deleteDevice(deployment, { id }, deviceSecret),
            DELETE_LIMIT_MS,
            'Deleting the device',
        )
    try {
        await send(secret)
    } catch (error) {
        if (secret === null || !isDeviceSecretMismatchError(error)) throw error
        // Without a secret the server still drops the push token.
        await send(null)
    }
}

/**
 * For a wipe, under {@link withRegistrationsPaused}. Reads the secrets while
 * the key store still has them; the returned function deletes the devices with
 * them, before the device store is cleared. Neither ever rejects.
 */
export const captureDevicesForDeletion = async (): Promise<
    () => Promise<void>
> => {
    const captured = await Promise.all(
        WALLET_MODES.map(async deployment => ({
            deployment,
            secret: await captureSecret(deployment),
        })),
    )
    return async () => {
        await Promise.all(
            WALLET_MODES.map(deployment =>
                whenRegistrationSettles(deployment, REGISTRATION_LIMIT_MS),
            ),
        )
        // No await in between: from here on no registration can change an id.
        const state = useDeviceStore.getState()
        await Promise.all(
            captured.map(async ({ deployment, secret }) => {
                const id = deviceIdForDeployment(state, deployment)
                if (!id) return
                try {
                    await deleteWithSecret(deployment, id, secret)
                } catch (error) {
                    logger.error('Failed to delete the device', {
                        deployment,
                        error,
                    })
                }
            }),
        )
    }
}
