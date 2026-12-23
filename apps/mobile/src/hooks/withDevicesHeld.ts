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
    holdDeviceSecrets,
    useDeviceStore,
    withRegistrationsPaused,
} from '@perawallet/wallet-core-device'

/** Nothing registers, and no window makes a device secret, during `wipe`. */
export const withDevicesHeld = async (
    wipe: () => Promise<void>,
): Promise<void> => {
    await withRegistrationsPaused(async () => {
        const releaseSecrets = await holdDeviceSecrets()
        try {
            await wipe()
        } finally {
            releaseSecrets()
        }
    })
    // The registration that the cleared stores set off was refused. Not after a
    // failed wipe: its accounts may still be there.
    useDeviceStore.setState(({ registrationRequests }) => ({
        registrationRequests: registrationRequests + 1,
    }))
}
