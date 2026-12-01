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

import { PWView } from '@components/core'
import {
    PreviewUnavailableCard,
    RECEIVE_UNKNOWN,
    SEND_UNKNOWN,
    WalletChangesCard,
} from '@modules/signing'
import { useStyles } from './styles'
import { useEthereumBatchBalanceChange } from './useEthereumBatchBalanceChange'

/** What every call of the batch together moves in and out of the account. */
export const EthereumBatchBalanceChange = () => {
    const styles = useStyles()
    const { scope, spend, receive, isComplete, isLoading, requesterHost } =
        useEthereumBatchBalanceChange()

    if (isComplete) {
        return (
            <WalletChangesCard
                scope={scope}
                spend={spend}
                receive={receive}
                isLoading={isLoading}
            />
        )
    }
    // An empty side here is one Pera can't read, not one that moves nothing.
    return (
        <PWView style={styles.container}>
            {(spend.length > 0 || receive.length > 0) && (
                <WalletChangesCard
                    scope={scope}
                    spend={spend}
                    receive={receive}
                    isLoading={isLoading}
                    emptySpend={SEND_UNKNOWN}
                    emptyReceive={RECEIVE_UNKNOWN}
                    isPartial
                />
            )}
            <PreviewUnavailableCard host={requesterHost} />
        </PWView>
    )
}
