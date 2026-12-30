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

import type { Nullable, Optional } from '@perawallet/wallet-core-shared'
import {
    CardEscrowNotConfiguredError,
    type CardAutoDrawOperations,
    type CardChainAdapter,
    type CardEscrowWithdrawals,
} from '@perawallet/wallet-core-card'
import {
    i18nKey,
    type ChainScope,
    type UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import {
    assertFixtureScope,
    FIXTURE_CHAIN_ID,
    FIXTURE_TOKEN_ID,
} from '../chain'
import type { Complete } from '../complete'
import { fixtureDescriptor } from '../descriptor'
import {
    findOnFixtureNode,
    isFixtureNodeFailure,
    requestFixtureNode,
    type FixtureNodeAccount,
    type FixtureNodeAutoDraw,
    type FixtureNodeCard,
    type FixtureNodeStatus,
    type FixtureNodeWithdrawal,
} from '../node-client'

/** The `network` label the fixture's card legs carry. */
const LEG_NETWORK = 'fixturehex'
const WITHDRAWAL_WAIT_SECONDS = 86_400

// The card contract is only deployed where the chain has a network.
const isDeployed = (scope: ChainScope): boolean => {
    assertFixtureScope(scope)
    return fixtureDescriptor.networks.some(({ id }) => id === scope.networkId)
}

const cardTransaction = (
    scope: ChainScope,
    sender: string,
    body: string,
): UnsignedTransaction => {
    assertFixtureScope(scope)
    return {
        scope,
        payload: { signer: sender, body },
        summary: {
            kind: 'transfer',
            title: { key: i18nKey('fixture.transfer') },
            direction: 'out',
            icon: 'send',
        },
        chainData: { family: 'fixture' },
    }
}

const cardOwnerOf = async (
    scope: ChainScope,
    cardAddress: string,
): Promise<Nullable<string>> => {
    if (!isDeployed(scope)) return null
    const card = await findOnFixtureNode<FixtureNodeCard>(
        `/cards/${cardAddress}`,
    )
    return card?.owner ?? null
}

const isAutoDrawEnabled = async (
    scope: ChainScope,
    ownerAddress: string,
): Promise<boolean> => {
    if (!isDeployed(scope)) return false
    const state = await findOnFixtureNode<FixtureNodeAutoDraw>(
        `/accounts/${ownerAddress}/auto-draw`,
    )
    return state?.isEnabled ?? false
}

const switchAutoDraw = async (
    isEnabled: boolean,
    address: Optional<string>,
    scope: ChainScope,
): Promise<void> => {
    if (!address) throw new Error('The account has no fixturehex address')
    if ((await isAutoDrawEnabled(scope, address)) === isEnabled) return
    await requestFixtureNode('/transactions', {
        body: { autoDraw: isEnabled, address },
    })
}

const autoDraw: Complete<CardAutoDrawOperations> = {
    enableAutoDraw: (account, _cardAddress, scope) =>
        switchAutoDraw(true, account.chains[FIXTURE_CHAIN_ID]?.address, scope),
    disableAutoDraw: (account, scope) =>
        switchAutoDraw(false, account.chains[FIXTURE_CHAIN_ID]?.address, scope),
}

const withdrawal: Complete<CardEscrowWithdrawals> = {
    buildRequest: async ({ scope, sender, cardAddress, amount }) => [
        cardTransaction(scope, sender, `withdraw:${cardAddress}:${amount}`),
    ],
    buildWithdraw: async ({ scope, sender, cardAddress }) => [
        cardTransaction(scope, sender, `release:${cardAddress}`),
    ],
    buildCancel: async ({ scope, sender, cardAddress }) => [
        cardTransaction(scope, sender, `cancel:${cardAddress}`),
    ],
    getPending: async (scope, ownerAddress) => {
        if (!isDeployed(scope)) return null
        const pending = await findOnFixtureNode<FixtureNodeWithdrawal>(
            `/accounts/${ownerAddress}/withdrawal`,
        )
        return pending
            ? {
                  card: pending.card,
                  recipient: ownerAddress,
                  asset: pending.asset,
                  amount: BigInt(pending.amount),
                  createdAt: pending.createdAt,
                  nonce: BigInt(pending.nonce),
              }
            : null
    },
    getWaitTimeSeconds: async scope =>
        isDeployed(scope) ? WITHDRAWAL_WAIT_SECONDS : null,
}

export const fixtureCardAdapter: Complete<CardChainAdapter> = {
    chainId: FIXTURE_CHAIN_ID,
    settlementAsset: scope => (isDeployed(scope) ? FIXTURE_TOKEN_ID : null),
    delegationApprovalRequest: ({ address, currency, txId, ...proof }) => ({
        path: '/v1/delegation/fixturehex/post-approval',
        data: {
            address,
            currency,
            txHash: txId,
            signature: proof.signature,
            token: proof.token,
        },
    }),
    getAssetBalance: async (scope, address, assetId) => {
        assertFixtureScope(scope)
        const account = await findOnFixtureNode<FixtureNodeAccount>(
            `/accounts/${address}`,
        )
        return BigInt(account?.assets[assetId] ?? '0')
    },
    awaitConfirmation: async (scope, txId) => {
        assertFixtureScope(scope)
        const { isConfirmed } = await requestFixtureNode<FixtureNodeStatus>(
            `/transactions/${txId}`,
        )
        if (!isConfirmed) throw new Error(`${txId} is not confirmed`)
    },
    buildManualDeposit: async ({ sender, cardAddress, amount }, scope) => {
        if (!isDeployed(scope)) throw new CardEscrowNotConfiguredError()
        return [
            cardTransaction(scope, sender, `deposit:${cardAddress}:${amount}`),
        ]
    },
    fundingSourceEligibility: account => {
        const holdsKey =
            !!account.chains[FIXTURE_CHAIN_ID] &&
            (account.custody.kind === 'local' ||
                account.custody.kind === 'hardware')
        return {
            canFund: holdsKey,
            canProveOwnership: holdsKey,
            canAutoDraw: holdsKey,
        }
    },
    describeError: error => {
        if (!isFixtureNodeFailure(error)) return null
        if (error.code === 'insufficient-balance') {
            return 'insufficient-native-balance'
        }
        return error.code === 'sponsor-unavailable'
            ? 'fee-sponsor-unavailable'
            : null
    },
    transactionUrl: (hash, legNetwork, scope) =>
        legNetwork === LEG_NETWORK && isDeployed(scope)
            ? (fixtureDescriptor.explorer.transactionUrl(
                  scope.networkId,
                  hash,
              ) ?? null)
            : null,
    isAutoDrawEnabled,
    findCardOwner: async (scope, registeredWallets) => {
        const owners = await Promise.all(
            registeredWallets
                .filter(wallet => wallet.network === LEG_NETWORK)
                .map(wallet => cardOwnerOf(scope, wallet.address)),
        )
        return owners.find(owner => owner !== null) ?? null
    },
    cardOwnerOf,
    useAutoDraw: () => autoDraw,
    withdrawal,
}
