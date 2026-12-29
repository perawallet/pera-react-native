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

import { AppState } from 'react-native'
import {
    isAccountsStoreTrustedForDeletion,
    useAccountsStore,
} from '@perawallet/wallet-core-accounts'
import { hasSecret, removeSecret } from '@perawallet/wallet-core-kms'
import {
    oweNewPin,
    PIN_RECORD_KEY_ID,
    useSecurityStore,
} from '@perawallet/wallet-core-security'
import {
    forgetKeystoreDamage,
    getProvider,
    isKeyMaterialDamaged,
    isMoreThanDeviceSecretSealed,
    mayHaveLostKeyMaterial,
} from '@perawallet/wallet-extension-provider'
import { i18n } from '../i18n'
import { waitForStoreHydration } from './waitForStoreHydration'

const HYDRATION_TIMEOUT_MS = 2000

// A prompt shown in the background fails on iOS, and on Android never answers.
const waitUntilActive = (): Promise<void> =>
    new Promise(resolve => {
        if (AppState.currentState === 'active') return resolve()
        const subscription = AppState.addEventListener('change', state => {
            if (state !== 'active') return
            subscription.remove()
            resolve()
        })
    })

// Keys can outlive their accounts, and are then offered as found wallets.
const isAnythingToProtect = (): boolean => {
    const { accounts, preservedRecords } = useAccountsStore.getState()
    return (
        !isAccountsStoreTrustedForDeletion() ||
        accounts.length > 0 ||
        preservedRecords.length > 0 ||
        isMoreThanDeviceSecretSealed()
    )
}

const confirmOwner = async (): Promise<void> => {
    await waitUntilActive()
    const owner = await getProvider().biometrics.confirmDeviceOwner(
        i18n.t('app.initialization_failed.pin_lost.prompt'),
    )
    // A device with no passcode has no owner check to offer.
    if (owner !== 'confirmed' && owner !== 'no-passcode') {
        throw new Error(`The device owner was not confirmed: ${owner}`)
    }
}

/**
 * A damaged keystore can come back with its keys but without a PIN record that
 * opens, and a wallet without that record opens with no PIN at all. Throws when the
 * device's owner isn't confirmed or the request isn't stored, so the launch stops
 * at its retry screen. Asked at every launch until a PIN is set.
 */
export const requireNewPinIfLost = async (): Promise<void> => {
    const isDamaged = await isKeyMaterialDamaged(PIN_RECORD_KEY_ID)
    if (!isDamaged && !mayHaveLostKeyMaterial(PIN_RECORD_KEY_ID)) {
        forgetKeystoreDamage()
        return
    }
    if (isAnythingToProtect()) await confirmOwner()
    await waitForStoreHydration(useSecurityStore, HYDRATION_TIMEOUT_MS)
    if (!oweNewPin())
        throw new Error('The request for a new PIN was not stored')
    // What is left of it locks the app for good, and a new PIN can't be saved over it.
    await removeSecret(PIN_RECORD_KEY_ID)
    if (hasSecret(PIN_RECORD_KEY_ID))
        throw new Error('The damaged PIN record was not removed')
}
