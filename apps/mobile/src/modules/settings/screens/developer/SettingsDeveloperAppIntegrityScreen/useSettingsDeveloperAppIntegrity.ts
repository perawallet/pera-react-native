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
import { useWalletDeployment } from '@perawallet/wallet-core-chain-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    getStoredIntegrityToken,
    removeSavedIntegrityTokens,
    useAppIntegrityRegistration,
    verifyIntegrityToken,
    useAppIntegrityStore,
    type IntegrityVerification,
} from '@perawallet/wallet-core-app-integrity'
import { toError, type Nullable } from '@perawallet/wallet-core-shared'

export type UseSettingsDeveloperAppIntegrityResult = {
    status: string
    integrityToken: Nullable<string>
    expiresAt: Nullable<string>
    lastError: Nullable<string>
    appEnvironment: string
    platform: string
    isSupported: boolean
    isBusy: boolean
    verifyResult: Nullable<IntegrityVerification>
    verifyError: Nullable<string>
    onRunHandshake: () => Promise<void>
    onVerifyToken: () => Promise<void>
    onClear: () => void
}

export const useSettingsDeveloperAppIntegrity =
    (): UseSettingsDeveloperAppIntegrityResult => {
        const deployment = useWalletDeployment()
        const { deviceInfo, appIntegrity } = getProvider()
        const { register, isRegistering } = useAppIntegrityRegistration()

        const status = useAppIntegrityStore(state => state.status)
        const integrityToken = useAppIntegrityStore(
            state => state.integrityToken,
        )
        const expiresAt = useAppIntegrityStore(state => state.expiresAt)
        const lastError = useAppIntegrityStore(state => state.lastError)
        const resetState = useAppIntegrityStore(state => state.resetState)

        const [isSupported, setIsSupported] = useState(false)
        const [isVerifying, setIsVerifying] = useState(false)
        const [verifyResult, setVerifyResult] =
            useState<Nullable<IntegrityVerification>>(null)
        const [verifyError, setVerifyError] = useState<Nullable<string>>(null)

        useEffect(() => {
            let active = true
            void appIntegrity.isSupported().then(supported => {
                if (active) setIsSupported(supported)
            })
            return () => {
                active = false
            }
        }, [appIntegrity])

        const onRunHandshake = useCallback(async () => {
            await register()
        }, [register])

        const onVerifyToken = useCallback(async () => {
            setVerifyError(null)
            setVerifyResult(null)
            const token = getStoredIntegrityToken()
            if (!token) {
                setVerifyError('No stored integrity token')
                return
            }
            setIsVerifying(true)
            try {
                setVerifyResult(
                    await verifyIntegrityToken({
                        integrityToken: token,
                        deployment,
                    }),
                )
            } catch (error) {
                setVerifyError(toError(error).message)
            } finally {
                setIsVerifying(false)
            }
        }, [deployment])

        const onClear = useCallback(() => {
            setVerifyResult(null)
            setVerifyError(null)
            resetState()
            // A saved token would come back on the next launch.
            void removeSavedIntegrityTokens()
        }, [resetState])

        return {
            status,
            integrityToken,
            expiresAt,
            lastError,
            appEnvironment: deviceInfo.getAppEnvironment(),
            platform: deviceInfo.getDevicePlatform(),
            isSupported,
            isBusy: isRegistering || isVerifying,
            verifyResult,
            verifyError,
            onRunHandshake,
            onVerifyToken,
            onClear,
        }
    }
