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

import { useCallback, useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    chainAccountOf,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { SubmissionError } from '@perawallet/wallet-core-signing'
import { cardAdapterFor } from '../chain-adapter'
import { cardQueryKeys } from './querykeys'
import { isCardOutcomeUnknown } from './useSubmitAndConfirmMutation'

/** The switch-off may never land, so unlike other sends the user has to check and repeat it. */
export class CardAutoFundingOffUnconfirmedError extends SubmissionError {}

export type UseCardAutoDrawResult = {
    /** Registers the delegation, then switches auto-draw on chain. */
    enableAutoDraw: (
        account: WalletAccount,
        cardAddress: string,
    ) => Promise<void>
    /** Resolves once off on chain; rejects with a `CardAutoFundingOffUnconfirmedError` while it may still land. */
    disableAutoDraw: (account: WalletAccount) => Promise<void>
}

export const useCardAutoDraw = (scope: ChainScope): UseCardAutoDrawResult => {
    // The chain picks the hook, so a scope must not change chain while mounted.
    const useAutoDraw = cardAdapterFor(scope).useAutoDraw
    const operations = useAutoDraw()
    const queryClient = useQueryClient()

    const switchKeyOf = useCallback(
        (account: WalletAccount) =>
            cardQueryKeys.autoDrawEnabled(
                scope,
                chainAccountOf(account, scope.chainId)?.address ?? null,
            ),
        [scope],
    )

    // The stored funding type is reconciled against the cached switch, so the
    // cache must hold the state just confirmed. Re-reading instead can reach a
    // node that has not seen that round yet and undo the user's switch.
    const recordSwitch = useCallback(
        (account: WalletAccount, isEnabled: boolean) => {
            queryClient.setQueryData(switchKeyOf(account), isEnabled)
        },
        [queryClient, switchKeyOf],
    )

    const enableAutoDraw = useCallback(
        async (account: WalletAccount, cardAddress: string) => {
            await operations.enableAutoDraw(account, cardAddress, scope)
            recordSwitch(account, true)
        },
        [operations, scope, recordSwitch],
    )
    const disableAutoDraw = useCallback(
        async (account: WalletAccount) => {
            try {
                await operations.disableAutoDraw(account, scope)
            } catch (error) {
                if (!isCardOutcomeUnknown(error)) throw error
                void queryClient.invalidateQueries({
                    queryKey: switchKeyOf(account),
                })
                throw new CardAutoFundingOffUnconfirmedError(
                    error.txIds,
                    error.classification,
                    error.nodeError,
                    { isUnanswered: error.isUnanswered },
                )
            }
            recordSwitch(account, false)
        },
        [operations, scope, recordSwitch, queryClient, switchKeyOf],
    )

    return useMemo(
        () => ({ enableAutoDraw, disableAutoDraw }),
        [enableAutoDraw, disableAutoDraw],
    )
}
