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
    useDeviceRegistration,
    type UseDeviceRegistrationOptions,
} from '@perawallet/wallet-core-device'
import { useDeviceAccountRegistrations } from '@hooks/useDeviceAccountRegistrations'

export type DeviceRegistrarProps = {
    subscribeToRetryEdge?: UseDeviceRegistrationOptions['subscribeToRetryEdge']
    canRegister?: UseDeviceRegistrationOptions['canRegister']
}

export const DeviceRegistrar = ({
    subscribeToRetryEdge,
    canRegister,
}: DeviceRegistrarProps): null => {
    useDeviceRegistration(useDeviceAccountRegistrations(), {
        subscribeToRetryEdge,
        canRegister,
    })
    return null
}
