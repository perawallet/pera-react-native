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
    getTransactionType,
    type AlgorandTransactionView,
} from '@perawallet/wallet-core-chain-algorand/blockchain'
import {
    baseUnitsToDisplayUnits,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import { useLanguage } from '@hooks/useLanguage'
import { useStyles } from './styles'
import {
    useNativeAsset,
    useSingleAssetDetailsQuery,
} from '@perawallet/wallet-core-assets'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import { ALGORAND_CHAIN_ID } from '@perawallet/wallet-core-chain-algorand/descriptor'
import { AssetAmount } from '@components/AssetAmount'
import { PWText, PWView } from '@components/core'
import { useResolvedAddress } from '@hooks/useResolvedAddress'

const getInnerTransactionCount = (tx: AlgorandTransactionView): number => {
    return tx.innerTxns?.length ?? 0
}

type TxTypeDetailsProps = {
    tx: AlgorandTransactionView
    isExternal?: boolean
}

export const TxTypeDetails = ({ tx, isExternal }: TxTypeDetailsProps) => {
    const scope = useSelectedScope(ALGORAND_CHAIN_ID)
    const nativeAsset = useNativeAsset(scope)
    const txType = getTransactionType(tx)
    const { t } = useLanguage()
    const styles = useStyles()
    const { displayName: senderDisplayName } = useResolvedAddress(
        tx.sender,
        scope,
        {
            format: 'long',
        },
    )
    const { data: asset, isPending } = useSingleAssetDetailsQuery(
        tx.assetTransferTransaction?.assetId?.toString() ?? '',
        scope,
    )

    let secondary: Nullable<React.ReactNode> = null

    switch (txType) {
        case 'payment': {
            if (tx.paymentTransaction) {
                const amount = baseUnitsToDisplayUnits(
                    tx.paymentTransaction.amount,
                    nativeAsset.decimals,
                )
                secondary = (
                    <AssetAmount
                        chainId={scope.chainId}
                        asset={nativeAsset}
                        density='compact'
                        value={amount}
                        showSymbol
                        variant='caption'
                        style={styles.secondaryText}
                        ignorePrivacyMode
                    />
                )
            }
            break
        }
        case 'asset-transfer': {
            if (tx.assetTransferTransaction) {
                secondary = (
                    <AssetAmount
                        chainId={scope.chainId}
                        asset={asset}
                        density='compact'
                        // Without the asset's decimals any figure is a guess.
                        value={
                            asset &&
                            baseUnitsToDisplayUnits(
                                tx.assetTransferTransaction.amount,
                                asset.decimals,
                            )
                        }
                        isLoading={isPending}
                        showSymbol
                        variant='caption'
                        style={styles.secondaryText}
                        ignorePrivacyMode
                    />
                )
            }
            break
        }
        case 'app-call': {
            const innerCount = getInnerTransactionCount(tx)
            if (innerCount > 0) {
                secondary = (
                    <PWText
                        variant='caption'
                        truncate
                        style={styles.secondaryText}
                    >
                        {t('transactions.app_call.inner_transactions', {
                            count: innerCount,
                        })}
                    </PWText>
                )
            } else if (tx.applicationTransaction?.applicationId) {
                secondary = (
                    <PWText
                        variant='caption'
                        truncate
                        style={styles.secondaryText}
                    >
                        {tx.applicationTransaction?.applicationId?.toString()}
                    </PWText>
                )
            } else {
                secondary = (
                    <PWText
                        variant='caption'
                        truncate
                        style={styles.secondaryText}
                    >
                        {senderDisplayName}
                    </PWText>
                )
            }
            break
        }
        default: {
            secondary = (
                <PWText
                    variant='caption'
                    truncate
                    style={styles.secondaryText}
                >
                    {senderDisplayName}
                </PWText>
            )
        }
    }

    return (
        <PWView style={styles.content}>
            <PWText
                truncate
                style={isExternal ? styles.secondaryText : styles.primaryText}
            >
                {t(`transactions.type.${tx.txType}`)}
            </PWText>
            {secondary}
        </PWView>
    )
}
