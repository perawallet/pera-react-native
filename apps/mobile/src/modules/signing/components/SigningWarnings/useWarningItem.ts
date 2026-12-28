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

import { Decimal } from 'decimal.js'
import {
    i18nKey,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import type { TransactionWarning } from '@perawallet/wallet-core-signing'
import {
    formatAssetAmount,
    useNativeAsset,
} from '@perawallet/wallet-core-assets'
import {
    LONG_ADDRESS_LENGTH,
    truncateMiddle,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { useLanguage } from '@hooks/useLanguage'
import type { WarningRowProps } from './WarningRow'

export type UseWarningItemParams = {
    warning: TransactionWarning
    isGroup: boolean
    scope: ChainScope
}

export type UseWarningItemResult = Pick<
    WarningRowProps,
    'icon' | 'message' | 'emphasis' | 'caption'
>

type AddressWarning = Extract<TransactionWarning, { senderAddress: string }>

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

const getWarningConfig = (type: AddressWarning['type'], isGroup: boolean) => {
    switch (type) {
        case 'close-account': {
            return {
                icon: 'trash' as const,
                messageKey: isGroup
                    ? i18nKey(
                          'transactions.warning.close_account_group_warning',
                      )
                    : i18nKey('transactions.warning.close_account_warning'),
                boldKey: null,
            }
        }
        case 'close-asset': {
            return {
                icon: 'unlink' as const,
                messageKey: isGroup
                    ? i18nKey('transactions.warning.close_asset_group_warning')
                    : i18nKey('transactions.warning.close_asset_warning'),
                boldKey: null,
            }
        }
        case 'delegation': {
            return {
                icon: 'rekey' as const,
                messageKey: isGroup
                    ? i18nKey('transactions.warning.rekey_group_warning')
                    : i18nKey('transactions.warning.rekey_warning'),
                boldKey: i18nKey('transactions.warning.rekey_warning_bold'),
            }
        }
        case 'asset-freeze': {
            return {
                icon: 'snowflake' as const,
                messageKey: isGroup
                    ? i18nKey('transactions.warning.asset_freeze_group_warning')
                    : i18nKey('transactions.warning.asset_freeze_warning'),
                boldKey: i18nKey(
                    'transactions.warning.asset_freeze_warning_bold',
                ),
            }
        }
        case 'app-clear': {
            return {
                icon: 'transactions/application-call' as const,
                messageKey: isGroup
                    ? i18nKey('transactions.warning.app_clear_group_warning')
                    : i18nKey('transactions.warning.app_clear_warning'),
                boldKey: null,
            }
        }
        case 'app-update': {
            return {
                icon: 'transactions/application-call' as const,
                messageKey: isGroup
                    ? i18nKey('transactions.warning.app_update_group_warning')
                    : i18nKey('transactions.warning.app_update_warning'),
                boldKey: null,
            }
        }
        case 'app-delete': {
            return {
                icon: 'transactions/application-call' as const,
                messageKey: isGroup
                    ? i18nKey('transactions.warning.app_delete_group_warning')
                    : i18nKey('transactions.warning.app_delete_warning'),
                boldKey: null,
            }
        }
        case 'asset-roles': {
            return {
                icon: 'transactions/asset-config' as const,
                messageKey: isGroup
                    ? i18nKey('transactions.warning.asset_roles_group_warning')
                    : i18nKey('transactions.warning.asset_roles_warning'),
                boldKey: null,
            }
        }
        case 'asset-destroy': {
            return {
                icon: 'transactions/asset-config' as const,
                messageKey: isGroup
                    ? i18nKey(
                          'transactions.warning.asset_destroy_group_warning',
                      )
                    : i18nKey('transactions.warning.asset_destroy_warning'),
                boldKey: null,
            }
        }
        case 'non-participation': {
            return {
                icon: 'transactions/key-registration' as const,
                messageKey: isGroup
                    ? i18nKey(
                          'transactions.warning.non_participation_group_warning',
                      )
                    : i18nKey('transactions.warning.non_participation_warning'),
                boldKey: i18nKey(
                    'transactions.warning.non_participation_warning_bold',
                ),
            }
        }
    }
}

/** The app or asset a warning is about, when its message doesn't name it. */
const subjectOf = (
    warning: AddressWarning,
    isGroup: boolean,
    t: (key: string, options?: Record<string, string>) => string,
): Optional<string> => {
    if ('targetAddress' in warning) {
        return warning.assetId === undefined
            ? undefined
            : `${t('transactions.common.asset_id')} ${warning.assetId}`
    }
    if (!isGroup) return undefined
    if (warning.type.startsWith('app-')) {
        return t('transactions.summary.app_id', { id: warning.targetId })
    }
    const asset = `${t('transactions.common.asset_id')} ${warning.targetId}`
    if (warning.type !== 'asset-roles') return asset
    const roles = ROLES.map(({ role, labelKey }) => {
        const address = warning.roles[role]
        const holder = address
            ? truncateMiddle(address, LONG_ADDRESS_LENGTH)
            : t('transactions.asset_config.no_role')
        return `${t(labelKey)}: ${holder}`
    })
    return [asset, ...roles].join('\n')
}

export const useWarningItem = ({
    warning,
    isGroup,
    scope,
}: UseWarningItemParams): UseWarningItemResult => {
    const nativeAsset = useNativeAsset(scope)
    const { t } = useLanguage()

    if (warning.type === 'high-fee') {
        return {
            icon: 'info',
            message: t('transactions.warning.high_fee_warning', {
                fee: formatAssetAmount(
                    new Decimal(warning.totalFee.toString()),
                    nativeAsset,
                ),
            }),
        }
    }

    const subject = subjectOf(warning, isGroup, t)
    const { icon, messageKey, boldKey } = getWarningConfig(
        warning.type,
        isGroup,
    )

    const from = t('transactions.warning.from_account', {
        address: truncateMiddle(warning.senderAddress, LONG_ADDRESS_LENGTH),
    })

    return {
        icon,
        message: t(
            messageKey,
            'targetAddress' in warning
                ? {
                      address: truncateMiddle(
                          warning.targetAddress,
                          LONG_ADDRESS_LENGTH,
                      ),
                  }
                : { id: warning.targetId },
        ),
        emphasis: boldKey ? t(boldKey) : undefined,
        caption: subject ? `${from}\n${subject}` : from,
    }
}
