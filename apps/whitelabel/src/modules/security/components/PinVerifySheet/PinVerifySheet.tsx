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

import { useEffect } from 'react'
import { UISheet } from '@components/core'
import { usePinVerificationStore } from '../../hooks/usePinVerificationStore'
import { PinVerifyContent } from './PinVerifyContent'

// Hosts every `useRequirePinVerification` request. Not dismissable by drag or
// backdrop, so a stray swipe can't fail the action; Cancel is explicit.
export const PinVerifySheet = () => {
    const isOpen = usePinVerificationStore(state => state.isOpen)
    const settle = usePinVerificationStore(state => state.settle)

    // A caller must never wait on a host that is gone.
    useEffect(() => () => settle(false), [settle])

    return (
        <UISheet
            isOpen={isOpen}
            isDismissable={false}
            onClose={() => settle(false)}
        >
            {/* Mounted per request so no digits carry over to the next one. */}
            {isOpen ? (
                <PinVerifyContent
                    onVerified={() => settle(true)}
                    onCancel={() => settle(false)}
                />
            ) : null}
        </UISheet>
    )
}
