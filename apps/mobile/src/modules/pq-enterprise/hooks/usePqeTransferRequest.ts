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

import { useCallback } from 'react'
import type { Decimal } from 'decimal.js'
import {
    isPqEnterpriseAccount,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { isNativeAssetId, type PeraAsset } from '@perawallet/wallet-core-assets'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    pqeAssetOf,
    pqeNetworkOf,
    useRequestPqeTransferMutation,
} from '@perawallet/wallet-core-pq-enterprise'
import { displayUnitsToBaseUnits } from '@perawallet/wallet-core-shared'
import { navigateToScreen } from '@modules/deeplink/core'
import { useRequirePinVerification } from '@modules/security'

export type PqeTransferInput = {
    account: WalletAccount
    scope: ChainScope
    asset: PeraAsset
    /** Display units. */
    amount: Decimal
    destination: string
}

export type UsePqeTransferRequestResult = {
    /** False when the user backed out of the PIN; throws when the custodian refuses. */
    requestTransfer: (input: PqeTransferInput) => Promise<boolean>
    openApprovals: (accountId: string) => void
}

/** The send flow's path for an account whose custodian builds and signs the transfer. */
export const usePqeTransferRequest = (): UsePqeTransferRequestResult => {
    const { requirePinVerification } = useRequirePinVerification()
    const { mutateAsync } = useRequestPqeTransferMutation()

    const requestTransfer = useCallback(
        async ({
            account,
            scope,
            asset,
            amount,
            destination,
        }: PqeTransferInput) => {
            if (!isPqEnterpriseAccount(account)) {
                throw new Error('The sender is not a PQ Enterprise account')
            }
            // The request is signed with the workspace passkey, which claims user verification.
            if (!(await requirePinVerification())) return false
            const network = pqeNetworkOf(scope)
            await mutateAsync({
                walletId: account.custody.walletId,
                destination,
                asset: pqeAssetOf(
                    network,
                    asset.assetId,
                    isNativeAssetId(scope.chainId, asset.assetId),
                ),
                amount: displayUnitsToBaseUnits(amount, asset.decimals),
            })
            return true
        },
        [requirePinVerification, mutateAsync],
    )

    // The send flow runs in its own navigator inside a sheet, which has no PqEnterprise route.
    const openApprovals = useCallback(
        (accountId: string) =>
            navigateToScreen(false, 'PqEnterprise', {
                screen: 'PqEnterpriseApprovals',
                params: { accountId },
            }),
        [],
    )

    return { requestTransfer, openApprovals }
}
