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
import {
    logger,
    withTimeout,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import { deviceIdForDeployment, useDeviceStore } from '../store'

type DeviceReplacedHandler = (deployment: WalletMode) => Promise<void>

const HANDLER_LIMIT_MS = 2000

let handler: Nullable<DeviceReplacedHandler> = null

/** The app clears here what it keeps on the phone about one device. */
export const setDeviceReplacedHandler = (
    next: Nullable<DeviceReplacedHandler>,
): void => {
    handler = next
}

/**
 * Runs the handler when `newId` takes the place of another device. Call it
 * before that id is stored: an app that stops in between then runs it again
 * with the next registration. A failure does not stop the registration.
 */
export const announceNewDevice = async (
    deployment: WalletMode,
    newId: string,
): Promise<void> => {
    const state = useDeviceStore.getState()
    const oldId =
        deviceIdForDeployment(state, deployment) ??
        state.deviceReplacedAt[deployment]?.givenUpId
    // The server may answer a create with the device it already has.
    if (!handler || !oldId || oldId === newId) return
    try {
        await withTimeout(
            handler(deployment),
            HANDLER_LIMIT_MS,
            'Clearing what belonged to the replaced device',
        )
    } catch (error) {
        logger.warn('Data of the replaced device was not cleared', {
            deployment,
            error,
        })
    }
}
