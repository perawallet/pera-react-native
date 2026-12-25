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

import { useAllAccounts } from '@perawallet/wallet-core-accounts'
import { useContacts } from '@perawallet/wallet-core-contacts'
import { useCapableChainId } from '@hooks/useCapableChainIds'
import { useLanguage } from '@hooks/useLanguage'
import type { SummaryContext } from '../summarize'

/**
 * The watch's rows and the approve handler's re-check both summarize with
 * this, so the digest the phone recomputes can't drift from the one it sent.
 */
export const useWatchSummaryContext = (
    isPrivacyMode: boolean,
): SummaryContext => {
    const { t, currentLanguage } = useLanguage()
    const accounts = useAllAccounts()
    const { contacts } = useContacts()
    const fallbackMultisigChainId = useCapableChainId('multisig')

    return {
        accounts,
        contacts,
        fallbackMultisigChainId,
        strings: {
            sharedAccountRequest: t('watch.shared_account_request'),
            dappRequest: t('watch.dapp_request'),
        },
        locale: currentLanguage,
        isPrivacyMode,
    }
}
