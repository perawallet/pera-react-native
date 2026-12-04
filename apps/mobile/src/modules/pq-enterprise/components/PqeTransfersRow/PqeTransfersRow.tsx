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

import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import { PWListItem } from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import { useStyles } from './styles'
import { usePqeTransfersRow } from './usePqeTransfersRow'

export type PqeTransfersRowProps = {
    account: WalletAccount
}

export const PqeTransfersRow = ({ account }: PqeTransfersRowProps) => {
    const styles = useStyles()
    const { t } = useLanguage()
    const { isVisible, pendingCount, handlePress } = usePqeTransfersRow(account)

    if (!isVisible) return null

    return (
        <PWListItem
            icon='text-document'
            title={
                pendingCount > 0
                    ? t('pq_enterprise.transfers_row.pending', {
                          total: pendingCount,
                      })
                    : t('pq_enterprise.transfers_row.title')
            }
            onPress={handlePress}
            style={styles.row}
            testID='pq_enterprise_transfers_row'
        />
    )
}
