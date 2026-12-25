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

import type { Decimal } from 'decimal.js'
import type { TFunction } from 'i18next'
import type { PeraAsset } from '@perawallet/wallet-core-assets'
import { toAllowanceAmount } from '@perawallet/wallet-core-chain-ethereum'
import {
    baseUnitsToDisplayUnits,
    toBigInt,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import type { EthereumTransactionPresentation } from '../../hooks/useEthereumTransactionPresentation'
import type {
    EthereumApprovalGrant,
    EthereumSimulationSectionState,
} from '../EthereumSimulationSection'

/** One permission the transaction grants or removes, from the simulation or else the call itself. */
export type EthereumPermission = {
    key: string
    spender: string
    /** Set when the spender is in the well-known contract registry. */
    spenderName?: string
    /** The token contract, or the NFT collection. */
    contract: string
    /** The token a fungible permission covers; null for an NFT or while its record is unread. */
    asset: Nullable<PeraAsset>
    collectionName?: string
    isCollectionWide: boolean
    grant: EthereumApprovalGrant
}

/** The token or collection a standard approval call is made on. */
export const approvedContractOf = (
    presentation: Pick<EthereumTransactionPresentation, 'standardCall'>,
): Optional<string> => {
    const { standardCall } = presentation
    return standardCall?.kind === 'token-approval' ||
        standardCall?.kind === 'nft-approval' ||
        standardCall?.kind === 'collection-approval'
        ? standardCall.contract
        : undefined
}

/** The token whose record a permission read from the call is shown with. */
export const permissionContractOf = (
    presentation: Pick<
        EthereumTransactionPresentation,
        'standardCall' | 'view'
    >,
): Optional<string> =>
    approvedContractOf(presentation) ?? presentation.view.permit2Grant?.contract

export const permissionSymbolOf = (
    permission: EthereumPermission,
    shortAddress: (address: string) => string,
): string =>
    permission.asset?.unitName ??
    permission.collectionName ??
    shortAddress(permission.contract)

// What a permission covers, when it is not a plain amount.
export const grantLabelOf = (
    permission: EthereumPermission,
    symbol: string,
    t: TFunction,
): string => {
    const { grant } = permission
    if (grant.kind === 'token') {
        return t('signing.review.permission_token', {
            collection: symbol,
            tokenId: grant.tokenId,
        })
    }
    if (grant.kind !== 'unlimited') return symbol
    return permission.isCollectionWide
        ? t('signing.review.permission_collection', { collection: symbol })
        : t('signing.review.permission_unlimited', { symbol })
}

const amountGrantOf = (
    amount: Optional<Decimal>,
    asset: Nullable<PeraAsset>,
    isIncrease: boolean,
): EthereumApprovalGrant => {
    if (amount === undefined) return { kind: 'unlimited' }
    // A revoke never gets here (it carries no spend approval), so a zero is a real grant of nothing.
    return {
        kind: 'amount',
        ...(asset
            ? {
                  amount: baseUnitsToDisplayUnits(amount, asset.decimals),
                  isBaseUnits: false,
              }
            : { amount, isBaseUnits: true }),
        ...(isIncrease && { isIncrease }),
    }
}

/**
 * The simulation's approvals when it has them; otherwise what a standard
 * approval call or a Permit2 `approve` grants, read from its calldata. `tokenAsset` is the approved
 * token's record, when the store has it.
 */
export const ethereumPermissionsOf = (
    presentation: Pick<
        EthereumTransactionPresentation,
        'standardCall' | 'view'
    >,
    simulation: EthereumSimulationSectionState,
    tokenAsset: Nullable<PeraAsset>,
): EthereumPermission[] => {
    if (simulation.status === 'success' && simulation.approvals.length > 0) {
        return simulation.approvals.map(approval => ({
            key: approval.key,
            spender: approval.spender,
            spenderName: approval.spenderName,
            contract: approval.contract,
            asset: approval.asset,
            isCollectionWide: approval.isCollectionWide,
            grant: approval.grant,
        }))
    }
    const { standardCall, view } = presentation
    switch (standardCall?.kind) {
        case 'token-approval': {
            const approval = standardCall.spendApproval
            const allowance = approval?.allowances[0]
            return [
                {
                    key: `${standardCall.contract}-${standardCall.spender}`,
                    spender: standardCall.spender,
                    spenderName: approval?.knownSpender?.name,
                    contract: standardCall.contract,
                    asset: tokenAsset,
                    isCollectionWide: false,
                    grant: approval
                        ? amountGrantOf(
                              allowance?.amount,
                              tokenAsset,
                              !!standardCall.isIncrease,
                          )
                        : { kind: 'revoke' },
                },
            ]
        }
        case 'nft-approval': {
            return [
                {
                    key: `${standardCall.contract}-${standardCall.tokenId}`,
                    spender: standardCall.spender,
                    contract: standardCall.contract,
                    asset: null,
                    collectionName: standardCall.collectionName,
                    isCollectionWide: false,
                    grant: standardCall.isRevocation
                        ? { kind: 'revoke' }
                        : { kind: 'token', tokenId: standardCall.tokenId },
                },
            ]
        }
        case 'collection-approval': {
            return [
                {
                    key: `${standardCall.contract}-${standardCall.operator}`,
                    spender: standardCall.operator,
                    contract: standardCall.contract,
                    asset: null,
                    isCollectionWide: true,
                    grant: standardCall.isApproved
                        ? { kind: 'unlimited' }
                        : { kind: 'revoke' },
                },
            ]
        }
        default: {
            const grant = view.permit2Grant
            if (!grant) return []
            return [
                {
                    key: `${grant.contract}-${grant.spender}`,
                    spender: grant.spender,
                    spenderName: view.knownSpender?.name,
                    contract: grant.contract,
                    asset: tokenAsset,
                    isCollectionWide: false,
                    grant: amountGrantOf(
                        toAllowanceAmount(toBigInt(grant.value)),
                        tokenAsset,
                        false,
                    ),
                },
            ]
        }
    }
}
