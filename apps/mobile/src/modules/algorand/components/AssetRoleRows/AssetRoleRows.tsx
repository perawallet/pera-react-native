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
    i18nKey,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { PWText } from '@components/core'
import { KeyValueRow } from '@components/KeyValueRow'
import { useLanguage } from '@hooks/useLanguage'
import { TransactionDetailAddress } from '@modules/signing'

const ROLES = [
    { role: 'manager', labelKey: i18nKey('transactions.asset_config.manager') },
    { role: 'reserve', labelKey: i18nKey('transactions.asset_config.reserve') },
    {
        role: 'freeze',
        labelKey: i18nKey('transactions.asset_config.freeze_addr'),
    },
    {
        role: 'clawback',
        labelKey: i18nKey('transactions.asset_config.clawback'),
    },
] as const

export type AssetRoleParams = Partial<
    Record<(typeof ROLES)[number]['role'], string>
>

export type AssetRoleRowsProps = {
    params?: AssetRoleParams
    scope: ChainScope
    showsEmptyRoles?: boolean
}

export const AssetRoleRows = ({
    params,
    scope,
    showsEmptyRoles = false,
}: AssetRoleRowsProps) => {
    const { t } = useLanguage()

    return ROLES.map(({ role, labelKey }) => {
        const address = params?.[role]
        if (!address && !showsEmptyRoles) {
            return null
        }
        return (
            <KeyValueRow
                key={role}
                title={t(labelKey)}
            >
                {address ? (
                    <TransactionDetailAddress
                        address={address}
                        scope={scope}
                    />
                ) : (
                    <PWText>{t('transactions.asset_config.no_role')}</PWText>
                )}
            </KeyValueRow>
        )
    })
}
