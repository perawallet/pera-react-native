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
    useAccountHoldingSources,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { Maybe } from '@perawallet/wallet-core-shared'
import { useUniqueAccountName } from '@hooks/useUniqueAccountName'

export type UseAccountHeaderDisplayResult = {
    shouldShowSecondaryLabel: boolean
}

export const useAccountHeaderDisplay = (
    account: Maybe<WalletAccount>,
): UseAccountHeaderDisplayResult => {
    const isMultiChain = useAccountHoldingSources(account).length > 1
    const { hasDuplicateName } = useUniqueAccountName()
    const isNameShared = !!account && hasDuplicateName(account)

    return {
        // An account on several chains has no single address to show, so the header names it without picking one; a shared name keeps it, as the only way to tell the accounts apart.
        shouldShowSecondaryLabel: !isMultiChain || isNameShared,
    }
}
