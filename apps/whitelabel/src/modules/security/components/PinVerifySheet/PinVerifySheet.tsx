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

import { UISheet } from '@components/core'
import { PinVerifyContent } from './PinVerifyContent'
import { usePinVerifySheet } from './usePinVerifySheet'

// Hosts every `useRequirePinVerification` request. Not dismissable by drag or
// backdrop, so a stray swipe can't fail the action; Cancel is explicit.
export const PinVerifySheet = () => {
    const { isOpen, contentId, handleVerified, handleCancel, handleDismissed } =
        usePinVerifySheet()

    return (
        <UISheet
            isOpen={isOpen}
            isDismissable={false}
            onClose={handleDismissed}
        >
            {/* Keyed per request so no digits carry over to the next one. */}
            {contentId !== null ? (
                <PinVerifyContent
                    key={contentId}
                    onVerified={handleVerified}
                    onCancel={handleCancel}
                />
            ) : null}
        </UISheet>
    )
}
