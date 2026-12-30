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
    toAssetInboxQuote,
    type AssetInboxSendFlow,
    type AssetOptInTxsParams,
    type InboxClaimTxsParams,
    type SendFlowChainAdapter,
} from '@perawallet/wallet-core-transactions'
import {
    i18nKey,
    type ChainScope,
    type UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import {
    assertFixtureScope,
    FIXTURE_CHAIN_ID,
    FIXTURE_NATIVE_ASSET_ID,
} from '../chain'
import type { Complete } from '../complete'
import {
    requestFixtureNode,
    type FixtureNodeAsset,
    type FixtureNodeInbox,
} from '../node-client'
import {
    assetRefOf,
    buildFixtureTransaction,
    FIXTURE_MIN_FEE,
    fixtureSummary,
    type FixtureTransferPayload,
} from '../transaction'

const transfer = (
    scope: ChainScope,
    params: {
        sender: string
        receiver: string
        assetId: string
        amount: bigint
        fee?: bigint
    },
): UnsignedTransaction => {
    const { sender, receiver, assetId, amount, fee } = params
    return buildFixtureTransaction(
        scope,
        {
            signer: sender,
            body: `to:${receiver}`,
            assetId,
            amount: String(amount),
            fee: String(fee ?? FIXTURE_MIN_FEE),
        },
        fixtureSummary({
            kind:
                assetId === FIXTURE_NATIVE_ASSET_ID
                    ? 'transfer'
                    : 'token-transfer',
            direction: 'out',
            counterparty: receiver,
            amount: {
                assetRef: assetRefOf(assetId),
                value: new Decimal(String(amount)),
            },
            icon: 'send',
        }),
    )
}

const holding = (
    scope: ChainScope,
    action: 'opt-in' | 'opt-out',
    signer: string,
    assetId: string,
): UnsignedTransaction =>
    buildFixtureTransaction(
        scope,
        {
            signer,
            body: `${action}:${assetId}`,
            assetId,
            fee: String(FIXTURE_MIN_FEE),
        },
        fixtureSummary({
            kind: 'token-transfer',
            direction: 'none',
            icon: action,
        }),
    )

const inboxLeg = (
    action: 'claim' | 'reject',
    { scope, sender, assetId, senderMinFee }: InboxClaimTxsParams,
): UnsignedTransaction =>
    buildFixtureTransaction(
        scope,
        {
            signer: sender,
            body: `${action}:${assetId}`,
            assetId,
            fee: String(senderMinFee),
        },
        fixtureSummary({
            kind: 'chain-specific',
            direction: action === 'claim' ? 'in' : 'none',
            icon: action === 'claim' ? 'receive' : 'unknown',
        }),
    )

const optInTxs = ({ scope, sender, assetId }: AssetOptInTxsParams) => [
    holding(scope, 'opt-in', sender, assetId),
]

const quoteFee = (quote: object): bigint => {
    if (!('fee' in quote) || typeof quote.fee !== 'string') {
        throw new Error('Not a fixturehex inbox quote')
    }
    return BigInt(quote.fee)
}

const assetInbox: Complete<AssetInboxSendFlow> = {
    fetchRequests: async ({ scope, address }) => {
        assertFixtureScope(scope)
        const { requests } = await requestFixtureNode<FixtureNodeInbox>(
            `/accounts/${address}/inbox`,
        )
        return Promise.all(
            requests.map(async ({ assetId, amount, sender }) => {
                const asset = await requestFixtureNode<FixtureNodeAsset>(
                    `/assets/${assetId}`,
                )
                return {
                    id: assetId,
                    inboxAddress: null,
                    totalAmount: new Decimal(amount),
                    asset: {
                        assetId,
                        name: asset.name,
                        unitName: asset.unitName,
                        decimals: asset.decimals,
                        totalSupply: new Decimal(asset.totalSupply),
                        creator: { address: asset.creator },
                    },
                    usdValue: null,
                    nativeGainOnClaim: new Decimal(0),
                    nativeGainOnReject: new Decimal(0),
                    senders: {
                        count: 1,
                        results: [
                            {
                                sender: { address: sender, name: null },
                                amount: new Decimal(amount),
                            },
                        ],
                    },
                    insufficientNativeForClaiming: false,
                    insufficientNativeForRejecting: false,
                    shouldUseFundsBeforeClaiming: false,
                    shouldUseFundsBeforeRejecting: false,
                }
            }),
        )
    },
    fetchSendSummary: async ({ scope }) => {
        assertFixtureScope(scope)
        return {
            quote: toAssetInboxQuote({ fee: String(FIXTURE_MIN_FEE) }),
            fundingAmount: 0n,
            networkFee: BigInt(FIXTURE_MIN_FEE),
        }
    },
    buildSendTxs: async ({ scope, quote, ...params }) => [
        transfer(scope, { ...params, fee: quoteFee(quote) }),
    ],
    buildClaimTxs: async params => [inboxLeg('claim', params)],
    buildRejectTxs: async params => [inboxLeg('reject', params)],
}

export const fixtureSendFlowAdapter: Complete<SendFlowChainAdapter> = {
    chainId: FIXTURE_CHAIN_ID,
    buildTransferTxs: async ({ scope, ...params }) => [transfer(scope, params)],
    express: {
        buildTxs: async ({
            scope,
            sender,
            receiver,
            assetId,
            amount,
            funding,
            senderFee,
            receiverFee,
        }) => [
            ...(funding > 0n
                ? [
                      transfer(scope, {
                          sender,
                          receiver,
                          assetId: FIXTURE_NATIVE_ASSET_ID,
                          amount: funding,
                          fee: senderFee,
                      }),
                  ]
                : []),
            buildFixtureTransaction(
                scope,
                {
                    signer: receiver,
                    body: `opt-in:${assetId}`,
                    assetId,
                    fee: String(receiverFee ?? FIXTURE_MIN_FEE),
                },
                fixtureSummary({
                    kind: 'token-transfer',
                    direction: 'none',
                    icon: 'opt-in',
                }),
            ),
            transfer(scope, {
                sender,
                receiver,
                assetId,
                amount,
                fee: senderFee,
            }),
        ],
    } satisfies Complete<NonNullable<SendFlowChainAdapter['express']>>,
    assetInbox,
    assetHolding: {
        buildOptInTxs: async params => optInTxs(params),
        buildOptOutGroups: async ({ scope, optOuts }) =>
            optOuts.map(({ sender, assetId }) => [
                holding(scope, 'opt-out', sender, assetId),
            ]),
    } satisfies Complete<NonNullable<SendFlowChainAdapter['assetHolding']>>,
    delegation: {
        buildTx: async ({ scope, sourceAddress, authorityAddress, minFee }) =>
            buildFixtureTransaction(
                scope,
                {
                    signer: sourceAddress,
                    body: `delegate:${authorityAddress}`,
                    fee: String(minFee),
                },
                fixtureSummary({
                    kind: 'chain-specific',
                    direction: 'none',
                    icon: 'unknown',
                }),
            ),
    } satisfies Complete<NonNullable<SendFlowChainAdapter['delegation']>>,
    transactionFee: transaction =>
        new Decimal(
            (transaction.payload as FixtureTransferPayload).fee ??
                FIXTURE_MIN_FEE,
        ),
    minFeeEstimate: minFee => ({
        assetRef: assetRefOf(FIXTURE_NATIVE_ASSET_ID),
        presets: [
            {
                id: 'standard',
                label: { key: i18nKey('errors.general.title') },
                amount: minFee,
                maxAmount: minFee,
            },
        ],
        defaultPresetId: 'standard',
    }),
}
