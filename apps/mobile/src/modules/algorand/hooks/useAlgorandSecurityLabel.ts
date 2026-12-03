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
    addressOn,
    useDelegatedAccount,
    usesNonPrimaryScheme,
} from '@perawallet/wallet-core-accounts'
import { i18nKey, type I18nKey } from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '@perawallet/wallet-core-shared'
import type { AccountChainSectionProps } from '@modules/accounts'

export const useAlgorandSecurityLabel = ({
    account,
    scope,
}: AccountChainSectionProps): Nullable<I18nKey> => {
    const delegated = useDelegatedAccount(
        addressOn(account, scope),
        scope.chainId,
    )

    // Algorand's post-quantum scheme is its only non-primary one.
    return delegated !== null && usesNonPrimaryScheme(delegated, scope.chainId)
        ? i18nKey('account_options.quantum_secure_algorand')
        : null
}
