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
import { isNotFoundError, type Optional } from '@perawallet/wallet-core-shared'
import type { DeviceResponse } from '../models'
import {
    assertRegistrationMaySend,
    assertRegistrationMayStore,
} from '../registrations/registrationQueue'
import {
    DeviceSecretUnavailableError,
    DeviceSecretUnreadableError,
    isDeviceSecretKnown,
    isDeviceSecretMismatchError,
    readDeviceSecretStatus,
} from '../secret'
import { deviceIdForDeployment, useDeviceStore } from '../store'

// The backend answers a known device that leaves its secret out as it answers
// an unknown one, and that answer replaces the device. So one that may have a
// secret is only sent with it. While the key store is unavailable, an install
// that knows of no secret still sends, but a 404 then proves nothing.
const canSendSecret = async (
    deployment: WalletMode,
    deviceId: Optional<string>,
    isAfterNotFound = false,
): Promise<boolean> => {
    const status = await readDeviceSecretStatus(deployment)
    assertRegistrationMaySend(deployment)
    const isBlocked =
        status === 'lost' ||
        (status === 'unreadable' &&
            (isAfterNotFound || isDeviceSecretKnown(deployment)))
    if (deviceId !== undefined && isBlocked) {
        throw new DeviceSecretUnavailableError(status)
    }
    return status === 'ok'
}

const sendOnce = async (
    deployment: WalletMode,
    deviceId: Optional<string>,
    hasSecret: boolean,
    send: () => Promise<DeviceResponse>,
): Promise<DeviceResponse> => {
    const store = useDeviceStore.getState()
    const before = store.secretRegistration[deployment]
    // Not one that creates a device: the new one does not hold the secret yet.
    const settlesDue = hasSecret && deviceId !== undefined && before === 'due'
    try {
        const response = await send()
        assertRegistrationMayStore(deployment)
        store.markRegistrationAccepted(deployment, settlesDue)
        return response
    } catch (error) {
        assertRegistrationMayStore(deployment)
        // A proof may have bound the secret while this request was on its way,
        // and another window may have settled that already.
        const now = useDeviceStore.getState().secretRegistration[deployment]
        const isOutdated = now !== before && now !== 'awaitingProof'
        if (isDeviceSecretMismatchError(error) && !isOutdated) {
            store.markDeviceSecretRefused(deployment, deviceId ?? null)
        }
        // The key store can lock between the status and the header.
        if (error instanceof DeviceSecretUnreadableError) {
            throw new DeviceSecretUnavailableError('unreadable')
        }
        throw error
    }
}

/**
 * One registration request, from inside the registration queue. A 404 reaches
 * the caller only when it is not about a secret left out, so it is safe to
 * re-create the device on it.
 */
export const sendRegistration = async (
    deployment: WalletMode,
    deviceId: Optional<string>,
    send: () => Promise<DeviceResponse>,
): Promise<DeviceResponse> => {
    const hasSecret = await canSendSecret(deployment, deviceId)
    try {
        return await sendOnce(deployment, deviceId, hasSecret, send)
    } catch (error) {
        if (deviceId === undefined || !isNotFoundError(error)) throw error
        // Another window replaced the device, so the secret is another device's.
        if (
            deviceIdForDeployment(useDeviceStore.getState(), deployment) !==
            deviceId
        ) {
            throw error
        }
        // Another window, or a proof that overlapped this request, may have
        // made a secret this request did not carry.
        const hasSecretNow = await canSendSecret(deployment, deviceId, true)
        if (hasSecret || !hasSecretNow) throw error
        return sendOnce(deployment, deviceId, true, send)
    }
}
