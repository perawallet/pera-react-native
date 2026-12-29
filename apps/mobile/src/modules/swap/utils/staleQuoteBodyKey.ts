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

import { i18nKey, type I18nKey } from '@perawallet/wallet-core-chain-contract'

/** The toast body that says why a stale quote needs a fresh confirm. */
export const staleQuoteBodyKey = ({
    isApprovalSent,
    hasHigherFee,
}: {
    isApprovalSent?: boolean
    hasHigherFee?: boolean
}): I18nKey => {
    if (hasHigherFee) {
        return isApprovalSent
            ? i18nKey('swap.quote.refreshed_higher_fee_after_approval_body')
            : i18nKey('swap.quote.refreshed_higher_fee_body')
    }
    return isApprovalSent
        ? i18nKey('swap.quote.refreshed_after_approval_body')
        : i18nKey('swap.quote.refreshed_body')
}
