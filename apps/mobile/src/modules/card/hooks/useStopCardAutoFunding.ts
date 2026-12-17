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
import { FundingType, setCardFundingType } from '@perawallet/wallet-core-card'
import { useRequirePinVerification } from '@modules/security'
import { useAutoDrawSwitch } from './useAutoDrawSwitch'
import { useCardFundingAccount } from './useCardFundingAccount'
import { useIsCardAutoFundingActive } from './useIsCardAutoFundingActive'

/**
 * `stopped` when auto-draw was switched off on chain, `not-active` when there
 * was nothing to stop, `cancelled` when the user backed out of the PIN prompt.
 */
export type StopCardAutoFundingOutcome = 'stopped' | 'not-active' | 'cancelled'

export type UseStopCardAutoFundingResult = {
    /** Rejects when the on-chain switch fails; the stored type is left as is. */
    stopAutoFunding: () => Promise<StopCardAutoFundingOutcome>
}

export const useStopCardAutoFunding = (): UseStopCardAutoFundingResult => {
    const isAutoFundingActive = useIsCardAutoFundingActive()
    const fundingAccount = useCardFundingAccount()
    const { disableAutoDraw } = useAutoDrawSwitch()
    const { requirePinVerification } = useRequirePinVerification()

    const stopAutoFunding =
        useCallback(async (): Promise<StopCardAutoFundingOutcome> => {
            if (!isAutoFundingActive || !fundingAccount) return 'not-active'
            // The funding account signs the on-chain kill(), so gate it like
            // the Manual switch in the funding-type sheet.
            if (!(await requirePinVerification())) return 'cancelled'
            await disableAutoDraw(fundingAccount)
            setCardFundingType(FundingType.Manual)
            return 'stopped'
        }, [
            isAutoFundingActive,
            fundingAccount,
            requirePinVerification,
            disableAutoDraw,
        ])

    return { stopAutoFunding }
}
