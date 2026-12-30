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

import { useCallback, useEffect, useState } from 'react'
import type {
    BiometricsAuthenticateFailureReason,
    BiometricType,
} from '@perawallet/wallet-extension-platform'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { biometricsController } from '../biometrics/biometricsController'
import type { BiometricsController } from '../biometrics/createBiometricsController'
import type { BiometricsDisabledReason } from '../models'
import { useSecurityStore } from '../store'

type UseBiometricsResult = Pick<
    BiometricsController,
    | 'checkBiometricsEnabled'
    | 'checkBiometricsAvailable'
    | 'enableBiometrics'
    | 'disableBiometrics'
    | 'unlockWithBiometrics'
    | 'completePendingBiometricRearm'
> & {
    isEnabled: boolean
    isAvailable: boolean
    /** Set only when the app turned biometrics off on the user's behalf. */
    disabledReason: Nullable<BiometricsDisabledReason>
    acknowledgeBiometricsDisabled: () => void
}

export const useBiometrics = (): UseBiometricsResult => {
    // Store-backed so Settings, the lock screen and PIN edit agree after a
    // reconcile run by any one of them.
    const isEnabled = useSecurityStore(state => state.isBiometricsEnabled)
    const disabledReason = useSecurityStore(
        state => state.biometricsDisabledReason,
    )
    const acknowledgedReason = useSecurityStore(
        state => state.acknowledgedBiometricsDisabledReason,
    )
    const [isAvailable, setIsAvailable] = useState(false)

    // `acknowledgedReason` is unused in the body and still a dependency: a
    // change to it has every mounted hook read `isAvailable` again.
    // The reconcile starts first so that a legacy sweep's evidence read is
    // queued ahead of this one, on the Expo queue they share.
    useEffect(() => {
        void biometricsController.reconcile()
        void biometricsController.readAvailability().then(setIsAvailable)
    }, [acknowledgedReason])

    const acknowledgeBiometricsDisabled = useCallback((): void => {
        biometricsController.acknowledgeBiometricsDisabled(disabledReason)
    }, [disabledReason])

    return {
        isEnabled,
        isAvailable,
        disabledReason,
        acknowledgeBiometricsDisabled,
        checkBiometricsEnabled: biometricsController.checkBiometricsEnabled,
        checkBiometricsAvailable: biometricsController.checkBiometricsAvailable,
        enableBiometrics: biometricsController.enableBiometrics,
        disableBiometrics: biometricsController.disableBiometrics,
        unlockWithBiometrics: biometricsController.unlockWithBiometrics,
        completePendingBiometricRearm:
            biometricsController.completePendingBiometricRearm,
    }
}

export type {
    EnableBiometricsFailureReason,
    EnableBiometricsResult,
    BiometricUnlockOptions,
    BiometricUnlockOutcome,
} from '../biometrics/createBiometricsController'
export type { BiometricType, BiometricsAuthenticateFailureReason }
