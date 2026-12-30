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
    InvalidSendParamsError,
    UnsupportedTransactionIntentError,
    type TransferChainAdapter,
} from '@perawallet/wallet-core-transactions'
import {
    i18nKey,
    type BuildContext,
    type ChainScope,
    type FeeEstimate,
    type TransactionIntent,
    type UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import {
    assertFixtureScope,
    FIXTURE_CHAIN_ID,
    FIXTURE_NATIVE_ASSET_ID,
    fixtureScope,
} from '../chain'
import type { Complete } from '../complete'
import {
    findOnFixtureNode,
    requestFixtureNode,
    type FixtureNodeAccount,
    type FixtureNodeApprovals,
    type FixtureNodeGap,
} from '../node-client'
import {
    assetRefOf,
    buildFixtureTransaction,
    FIXTURE_MIN_FEE,
    fixtureSummary,
    transferBodyOf,
} from '../transaction'

/** Base units of the native asset each held token locks. */
const HOLDING_RESERVE = 100_000
const ZERO_ADDRESS = /^t?fx0{40}$/

// Synced balances, so `spendableBalance` answers offline.
const balances = new Map<string, Map<string, Decimal>>()

const balanceKey = (scope: ChainScope, address: string): string =>
    `${scope.networkId}:${address}`

/** `amount` is in base units of `assetId`. */
export const seedFixtureBalance = (
    address: string,
    assetId: string,
    amount: Decimal,
    scope: ChainScope = fixtureScope(),
): void => {
    const key = balanceKey(scope, address)
    const held = balances.get(key) ?? new Map<string, Decimal>()
    balances.set(key, held.set(assetId, amount))
}

export const clearFixtureBalances = (): void => balances.clear()

const PRESETS = [
    { id: 'standard', multiplier: 1, waitSeconds: 10 },
    { id: 'fast', multiplier: 2, waitSeconds: 3 },
] as const

const feeOf = (presetId?: string): string => {
    const preset = PRESETS.find(({ id }) => id === presetId) ?? PRESETS[0]
    return String(FIXTURE_MIN_FEE * preset.multiplier)
}

const assertOwnIntent = (
    intent: TransactionIntent,
    { scope }: BuildContext,
): void => {
    assertFixtureScope(scope)
    const assetRef =
        intent.kind === 'approval-revoke' ? undefined : intent.assetRef
    if (assetRef && assetRef.chainId !== FIXTURE_CHAIN_ID) {
        throw new InvalidSendParamsError()
    }
}

const unsupported = (intent: never): never => {
    const { kind } = intent as TransactionIntent
    throw new UnsupportedTransactionIntentError(kind, FIXTURE_CHAIN_ID)
}

const transactionOf = (
    intent: TransactionIntent,
    context: BuildContext,
): UnsignedTransaction => {
    const fee = feeOf(context.feePresetId)
    switch (intent.kind) {
        case 'transfer': {
            const { from, to, assetRef, amount } = intent
            if (!amount.isInteger() || amount.isNegative()) {
                throw new InvalidSendParamsError()
            }
            const isNative = assetRef.assetId === FIXTURE_NATIVE_ASSET_ID
            return buildFixtureTransaction(
                context.scope,
                {
                    signer: from,
                    body: transferBodyOf(
                        to,
                        assetRef.assetId,
                        amount.toFixed(),
                    ),
                    assetId: assetRef.assetId,
                    amount: amount.toFixed(),
                    fee,
                },
                fixtureSummary({
                    kind: isNative ? 'transfer' : 'token-transfer',
                    direction: 'out',
                    counterparty: to,
                    amount: { assetRef, value: amount },
                    icon: 'send',
                }),
            )
        }
        case 'asset-opt-in': {
            return buildFixtureTransaction(
                context.scope,
                {
                    signer: intent.account,
                    body: `opt-in:${intent.assetRef.assetId}`,
                    assetId: intent.assetRef.assetId,
                    fee,
                },
                fixtureSummary({
                    kind: 'token-transfer',
                    direction: 'none',
                    icon: 'opt-in',
                }),
            )
        }
        case 'approval-revoke': {
            return buildFixtureTransaction(
                context.scope,
                {
                    signer: intent.account,
                    body: `revoke:${intent.approval.spender}`,
                    fee,
                },
                fixtureSummary({
                    kind: 'approval',
                    direction: 'none',
                    counterparty: intent.approval.spender,
                    icon: 'approval',
                }),
            )
        }
        default: {
            return unsupported(intent)
        }
    }
}

/** `rawTransaction` is the JSON payload, signed or not. */
const signerIn = (rawTransaction: string): string => {
    const { signer } = JSON.parse(rawTransaction) as { signer?: string }
    if (!signer) throw new InvalidSendParamsError()
    return signer
}

const feeEstimate = (): FeeEstimate => {
    const [standard, fast] = PRESETS.map(({ id, multiplier, waitSeconds }) => ({
        id,
        label: { key: i18nKey('errors.general.title') },
        amount: new Decimal(FIXTURE_MIN_FEE * multiplier),
        maxAmount: new Decimal(FIXTURE_MIN_FEE * multiplier * 2),
        estimatedWaitSeconds: waitSeconds,
    }))
    return {
        assetRef: assetRefOf(FIXTURE_NATIVE_ASSET_ID),
        presets: [standard, fast],
        defaultPresetId: standard.id,
    }
}

const sumOf = (values: Decimal[]): Decimal =>
    values.reduce((sum, value) => sum.plus(value), new Decimal(0))

export const fixtureTransferAdapter: Complete<TransferChainAdapter> = {
    chainId: FIXTURE_CHAIN_ID,
    build: async (intent, context) => {
        assertOwnIntent(intent, context)
        return [transactionOf(intent, context)]
    },
    getFeeEstimate: async (intent, context) => {
        assertOwnIntent(intent, context)
        return feeEstimate()
    },
    isZeroAddress: address => ZERO_ADDRESS.test(address.toLowerCase()),
    spendableBalance: async ({ account, asset, scope, fee, inFlight }) => {
        assertFixtureScope(scope)
        if (asset.chainId !== FIXTURE_CHAIN_ID) {
            throw new InvalidSendParamsError()
        }
        const address = account.chains[FIXTURE_CHAIN_ID]?.address ?? ''
        const held = balances.get(balanceKey(scope, address))
        const balance = held?.get(asset.assetId) ?? new Decimal(0)
        const isNative = asset.assetId === FIXTURE_NATIVE_ASSET_ID
        const tokenCount = [...(held?.keys() ?? [])].filter(
            assetId => assetId !== FIXTURE_NATIVE_ASSET_ID,
        ).length
        const outflows = (inFlight ?? []).flatMap(spend =>
            spend.outflows
                .filter(({ assetRef }) => assetRef.assetId === asset.assetId)
                .map(({ value }) => value),
        )
        const fees = isNative
            ? (inFlight ?? []).flatMap(spend => spend.maxFee ?? [])
            : []
        const holding = new Decimal(isNative ? tokenCount * HOLDING_RESERVE : 0)
        const reserved = sumOf([holding, ...outflows, ...fees])
        const available = balance.minus(reserved)
        return {
            balance,
            max: Decimal.max(isNative ? available.minus(fee) : available, 0),
            reserved,
            reserveNotice: holding.gt(0)
                ? {
                      title: { key: i18nKey('errors.general.title') },
                      body: [{ key: i18nKey('errors.general.body') }],
                      isFirm: true,
                  }
                : undefined,
            emptyAccount:
                isNative && tokenCount === 0 && balance.gt(0)
                    ? {
                          amount: balance,
                          notice: {
                              title: { key: i18nKey('errors.general.title') },
                              body: [{ key: i18nKey('errors.general.body') }],
                          },
                      }
                    : undefined,
        }
    },
    recipientWarning: async ({ recipient, asset, scope }) => {
        assertFixtureScope(scope)
        if (asset.assetId === FIXTURE_NATIVE_ASSET_ID) return undefined
        const node = await findOnFixtureNode<FixtureNodeAccount>(
            `/accounts/${recipient}`,
        )
        return node && asset.assetId in node.assets
            ? undefined
            : {
                  title: { key: i18nKey('errors.general.title') },
                  body: [{ key: i18nKey('errors.general.body') }],
              }
    },
    holdingReserve: scope => {
        assertFixtureScope(scope)
        return new Decimal(HOLDING_RESERVE)
    },
    buildReplacement: async ({ kind, rawTransaction, summary }, context) => {
        const { body } = JSON.parse(rawTransaction) as { body?: string }
        const signer = signerIn(rawTransaction)
        return [
            buildFixtureTransaction(
                context.scope,
                {
                    signer,
                    body: kind === 'speed-up' && body ? body : `to:${signer}`,
                    fee: feeOf('fast'),
                },
                (kind === 'speed-up' ? summary : undefined) ??
                    fixtureSummary({
                        kind: 'transfer',
                        direction: 'self',
                        icon: 'self',
                    }),
            ),
        ]
    },
    findBlockingGap: async ({ rawTransaction }, { scope }) => {
        assertFixtureScope(scope)
        const { sequence } = await requestFixtureNode<FixtureNodeGap>(
            `/accounts/${signerIn(rawTransaction)}/gap`,
        )
        return sequence
    },
    buildGapFill: async ({ rawTransaction, sequence }, context) => [
        buildFixtureTransaction(
            context.scope,
            {
                signer: signerIn(rawTransaction),
                body: `noop:${sequence}`,
                fee: feeOf(),
            },
            fixtureSummary({
                kind: 'chain-specific',
                direction: 'none',
                icon: 'unknown',
            }),
        ),
    ],
    listApprovals: async (account, scope) => {
        assertFixtureScope(scope)
        const { approvals } = await requestFixtureNode<FixtureNodeApprovals>(
            `/accounts/${account}/approvals`,
        )
        return {
            approvals: approvals.map(({ assetId, spender, amount }) => ({
                kind: 'allowance' as const,
                assetRef: assetRefOf(assetId),
                spender,
                amount: amount === undefined ? undefined : new Decimal(amount),
            })),
            isIncomplete: false,
        }
    },
    addressPoisoning: () => ({
        lookalikeMatchedChars: 6,
        dustCeiling: new Decimal(FIXTURE_MIN_FEE),
    }),
}
