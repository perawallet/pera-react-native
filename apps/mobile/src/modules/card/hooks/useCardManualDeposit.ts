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

import { useCallback, useMemo, useState } from 'react'
import type { Decimal } from 'decimal.js'
import { useQueryClient } from '@tanstack/react-query'
import {
    assertEscrowCardOnScope,
    buildCardManualDeposit,
    getCardSettlementAssetId,
    useCardStore,
    useSubmitAndConfirmMutation,
} from '@perawallet/wallet-core-card'
import {
    addressOn,
    getOnChainAccountStateQueryKey,
    invalidateAccountQueriesForAddresses,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { useAssetsQuery } from '@perawallet/wallet-core-assets'
import { useMinimumFeeCalculator } from '@perawallet/wallet-core-signing'
import {
    assertOnline,
    toError,
    displayUnitsToBaseUnits,
} from '@perawallet/wallet-core-shared'
import { i18nKey } from '@perawallet/wallet-core-chain-contract'
import { useLanguage } from '@hooks/useLanguage'
import { useCardScope } from './useCardScope'
import { USDC_FALLBACK_DECIMALS } from '../utils/usdc'

/**
 * Thrown when there is no escrow card to act on: none has been created on this
 * network yet, its owner is no longer in the wallet, or the network has no
 * known USDC.
 */
export class CardEscrowUnavailableError extends Error {
    constructor() {
        super('No escrow card available')
        this.name = 'CardEscrowUnavailableError'
    }
}

export type CardManualDepositParams = {
    account: WalletAccount
    /** Display units, e.g. `0.4` USDC. */
    amount: Decimal
}

export type UseCardManualDepositResult = {
    deposit: (params: CardManualDepositParams) => Promise<{ txIds: string[] }>
    isDepositing: boolean
}

const SOURCE = {
    name: 'card-add-funds',
    descriptionKey: i18nKey('peraCard.signing.add_funds_source_description'),
}

/**
 * Manual funding is a transfer of the settlement asset to the card's own
 * account. Baanx has no deposit endpoint for non-custodial platforms, and the
 * balance the app shows is read straight off that account.
 */
export const useCardManualDeposit = (): UseCardManualDepositResult => {
    const { t } = useLanguage()
    const scope = useCardScope()
    const queryClient = useQueryClient()
    const { mutateAsync: submit } = useSubmitAndConfirmMutation(scope)
    const { assignFeeToGroup } = useMinimumFeeCalculator(scope.chainId)
    const escrowCardAddress = useCardStore(state => state.escrowCardAddress)
    const usdcAssetId = useMemo(() => getCardSettlementAssetId(scope), [scope])
    const { data: assets } = useAssetsQuery(
        scope,
        usdcAssetId ? [usdcAssetId] : [],
    )
    const [isDepositing, setIsDepositing] = useState(false)

    const deposit = useCallback(
        async ({
            account,
            amount,
        }: CardManualDepositParams): Promise<{ txIds: string[] }> => {
            assertEscrowCardOnScope(scope)
            const sender = addressOn(account, scope)
            if (
                escrowCardAddress === null ||
                usdcAssetId === null ||
                sender === undefined
            ) {
                throw new CardEscrowUnavailableError()
            }
            setIsDepositing(true)
            try {
                const decimals =
                    assets.get(usdcAssetId)?.decimals ?? USDC_FALLBACK_DECIMALS
                const baseUnits = BigInt(
                    displayUnitsToBaseUnits(amount, decimals).toFixed(0),
                )
                const buildTransactions = async () => {
                    assertOnline()
                    const transactions = await buildCardManualDeposit(
                        {
                            sender,
                            cardAddress: escrowCardAddress,
                            amount: baseUnits,
                        },
                        scope,
                    )
                    // Quantum senders need a fee sized for their larger
                    // signature, which the builder's default estimate undercuts.
                    const { transactions: unsignedTxs } =
                        await assignFeeToGroup({ transactions })
                    return unsignedTxs
                }

                try {
                    return await submit({
                        sender,
                        action: 'deposit',
                        amount: baseUnits,
                        buildTransactions,
                        source: {
                            name: SOURCE.name,
                            description: t(SOURCE.descriptionKey),
                        },
                    })
                } finally {
                    // Also on a failure: an unconfirmed transfer may have moved the USDC.
                    await queryClient.invalidateQueries({
                        queryKey: getOnChainAccountStateQueryKey(
                            escrowCardAddress,
                            scope,
                        ),
                    })
                    invalidateAccountQueriesForAddresses(queryClient, [sender])
                }
            } catch (error) {
                throw toError(error)
            } finally {
                setIsDepositing(false)
            }
        },
        [
            assets,
            assignFeeToGroup,
            escrowCardAddress,
            queryClient,
            scope,
            submit,
            t,
            usdcAssetId,
        ],
    )

    return { deposit, isDepositing }
}
