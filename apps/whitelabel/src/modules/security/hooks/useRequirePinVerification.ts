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

import { useCallback } from 'react'
import { usePinCode } from '@perawallet/wallet-core-security'
import { usePinVerificationStore } from './usePinVerificationStore'

/**
 * Shared PIN gate for sensitive actions. Resolves true when verified (or no
 * PIN is configured) and false when the user cancels. Needs `PinVerifySheet`
 * mounted.
 */
export const useRequirePinVerification = (): (() => Promise<boolean>) => {
    const { checkPinEnabled } = usePinCode()
    const request = usePinVerificationStore(state => state.request)

    return useCallback(async () => {
        if (!(await checkPinEnabled())) return true
        return request()
    }, [checkPinEnabled, request])
}
