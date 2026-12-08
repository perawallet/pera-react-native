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

import { useMemo } from 'react'
import {
    AuthorityTargetCategories,
    useAuthorityTargetCategories,
    type AuthorityTargetCategory,
} from '@perawallet/wallet-core-accounts'
import { i18nKey, type I18nKey } from '@perawallet/wallet-core-chain-contract'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import { ALGORAND_CHAIN_ID } from '@perawallet/wallet-core-chain-algorand/descriptor'
import type { IconName } from '@components/core'
import { useCapability } from '@hooks/useCapability'

export type RekeyOptionRow = {
    target: AuthorityTargetCategory
    testID: string
    titleKey: I18nKey
    descriptionKey: I18nKey
    icon: IconName
}

// In display order; a row shows only when the chain lists a kind under its target.
const ROWS: readonly RekeyOptionRow[] = [
    {
        target: AuthorityTargetCategories.hardware,
        testID: 'rekey_option_ledger',
        titleKey: i18nKey('account_options.rekey_option_ledger_title'),
        descriptionKey: i18nKey(
            'account_options.rekey_option_ledger_description',
        ),
        icon: 'ledger',
    },
    {
        target: AuthorityTargetCategories.standard,
        testID: 'rekey_option_standard',
        titleKey: i18nKey('account_options.rekey_option_standard_title'),
        descriptionKey: i18nKey(
            'account_options.rekey_option_standard_description',
        ),
        icon: 'wallet',
    },
    {
        target: AuthorityTargetCategories.postQuantum,
        testID: 'rekey_option_quantum',
        titleKey: i18nKey('account_options.rekey_option_quantum_title'),
        descriptionKey: i18nKey(
            'account_options.rekey_option_quantum_description',
        ),
        icon: 'quantum',
    },
    {
        target: AuthorityTargetCategories.shared,
        testID: 'rekey_option_shared',
        titleKey: i18nKey('account_options.rekey_option_shared_title'),
        descriptionKey: i18nKey(
            'account_options.rekey_option_shared_description',
        ),
        icon: 'people',
    },
]

export type UseRekeyOptionsContentResult = {
    rows: readonly RekeyOptionRow[]
}

export const useRekeyOptionsContent = (): UseRekeyOptionsContentResult => {
    const scope = useSelectedScope(ALGORAND_CHAIN_ID)
    const categories = useAuthorityTargetCategories(scope)
    const canUseLedger = useCapability({ anyChain: 'ledger' })
    const isQuantumEnabled = useCapability({
        platform: 'quantum',
        anyChain: 'quantumAccounts',
    })
    const canUseMultisig = useCapability({
        platform: 'sharedAccounts',
        anyChain: 'multisig',
    })

    const rows = useMemo(() => {
        const isSwitchedOn = (target: AuthorityTargetCategory): boolean => {
            if (target === AuthorityTargetCategories.hardware) {
                return canUseLedger
            }
            if (target === AuthorityTargetCategories.postQuantum) {
                return isQuantumEnabled
            }
            if (target === AuthorityTargetCategories.shared) {
                return canUseMultisig
            }
            return true
        }
        return ROWS.filter(
            row => categories.includes(row.target) && isSwitchedOn(row.target),
        )
    }, [categories, canUseLedger, isQuantumEnabled, canUseMultisig])

    return { rows }
}
