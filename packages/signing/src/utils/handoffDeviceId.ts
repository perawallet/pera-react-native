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

import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { deploymentOf } from '@perawallet/wallet-core-config'
import {
    deviceIdForDeployment,
    useDeviceStore,
} from '@perawallet/wallet-core-device'

/** The current device id: the backend ignores the device secret sent with the id of a replaced device. */
export const handoffDeviceIdOf = ({
    scope,
    deviceId,
}: {
    scope: ChainScope
    deviceId: string
}): string => {
    const deployment = deploymentOf(scope)
    const currentId =
        deployment === null
            ? null
            : deviceIdForDeployment(useDeviceStore.getState(), deployment)
    return currentId ?? deviceId
}
