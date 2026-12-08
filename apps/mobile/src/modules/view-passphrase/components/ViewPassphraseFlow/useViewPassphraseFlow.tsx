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
import { useBottomSheet } from '@modules/bottom-sheet'
import { useRequirePinVerification } from '@modules/security'
import { useHaptics } from '@hooks/useHaptics'
import { useRestorePassphraseLauncher } from '@modules/backup'
import {
    PassphraseAcknowledgeContent,
    type PassphraseAcknowledgeContentResult,
} from '../PassphraseAcknowledgeContent'
import {
    ViewPassphraseContent,
    type ViewPassphraseContentResult,
} from '../ViewPassphraseContent'

export type UseViewPassphraseFlowResult = {
    openViewPassphraseFlow: (
        address: string,
        accountId?: string,
    ) => Promise<void>
}

/**
 * Imperative view-passphrase flow: PIN gate (if enabled) → acknowledge →
 * display. Each step opens via the managed bottom-sheet system, so the
 * flow runs even if the caller's host sheet has been dismissed (which is
 * desirable — callers like AccountOptionsContent dismiss themselves
 * before opening this flow to avoid stacked sheets).
 */
export const useViewPassphraseFlow = (): UseViewPassphraseFlowResult => {
    const { requirePinVerification } = useRequirePinVerification()
    const { request: requestBottomSheet } = useBottomSheet()
    const haptics = useHaptics()
    const launchRestorePassphrase = useRestorePassphraseLauncher()

    const openViewPassphraseFlow = useCallback(
        async (address: string, accountId?: string) => {
            if (!(await requirePinVerification())) return

            haptics.warning()
            const ack =
                await requestBottomSheet<PassphraseAcknowledgeContentResult>({
                    contents: (
                        <PassphraseAcknowledgeContent
                            address={address}
                            accountId={accountId}
                        />
                    ),
                    options: {
                        size: 'modal',
                        enablePanDownToClose: true,
                        autoCreateContainer: false,
                    },
                })
            if (ack !== 'confirm') return

            const shown = await requestBottomSheet<ViewPassphraseContentResult>(
                {
                    contents: (
                        <ViewPassphraseContent
                            address={address}
                            accountId={accountId}
                        />
                    ),
                    options: {
                        size: 'modal',
                        enablePanDownToClose: true,
                        autoCreateContainer: false,
                    },
                },
            )
            if (shown === 'restore') launchRestorePassphrase(address, accountId)
        },
        [
            requirePinVerification,
            requestBottomSheet,
            haptics,
            launchRestorePassphrase,
        ],
    )

    return { openViewPassphraseFlow }
}
