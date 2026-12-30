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
    commitSecret,
    getSecretMetadata,
    hasSecret,
    removeSecret,
    withSecret,
} from '@perawallet/wallet-core-kms'
import { getKeystore, getProvider } from '@perawallet/wallet-extension-provider'
import { readLockoutClocks } from '../lockout'
import { hydrateLockoutState } from '../lockoutHydration'
import { useSecurityStore } from '../store'
import { createBiometricsController } from './createBiometricsController'

/** The app's one controller: every caller has to share its in-flight work. */
export const biometricsController = createBiometricsController({
    biometrics: () => getProvider().biometrics,
    keystoreReady: () => getKeystore().ready,
    secrets: () => ({
        commitSecret,
        withSecret,
        hasSecret,
        removeSecret,
        getSecretMetadata,
    }),
    securityState: () => useSecurityStore.getState(),
    // Joins the lock screen's hydration instead of decrypting the record a
    // second time on a cold start.
    readRecordLockout: async () => {
        const state = await hydrateLockoutState({
            withSecret,
            commitSecret,
            removeSecret,
        })
        return state?.lockout ?? null
    },
    readLockoutClocks,
})
