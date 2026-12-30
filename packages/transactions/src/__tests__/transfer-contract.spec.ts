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
import { describe } from 'vitest'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { AssetRef } from '@perawallet/wallet-core-chain-contract'
import {
    FIXTURE_CHAIN_ID,
    FIXTURE_NATIVE_ASSET_ID,
    FIXTURE_TOKEN_ID,
    fixtureScope,
} from '@perawallet/wallet-core-chain-fixture/chain'
import { omitOptional } from '@perawallet/wallet-core-chain-fixture/complete'
import {
    clearFixtureBalances,
    fixtureTransferAdapter,
    seedFixtureBalance,
} from '@perawallet/wallet-core-chain-fixture/transactions'
import type { TransferChainAdapter } from '../transfer-adapter'
import {
    transferContractTests,
    type TransferContractFixtures,
} from './transfer-contract'

const NATIVE: AssetRef = {
    chainId: FIXTURE_CHAIN_ID,
    assetId: FIXTURE_NATIVE_ASSET_ID,
}
const TOKEN: AssetRef = { ...NATIVE, assetId: FIXTURE_TOKEN_ID }
const ALICE = `fx${'a'.repeat(40)}`
const BOB = `fx${'b'.repeat(40)}`
// Base units of the native asset.
const BALANCE = new Decimal(1_000_000)

const SENDER: WalletAccount = {
    id: 'alice',
    name: 'alice',
    custody: { kind: 'watch' },
    chains: { [FIXTURE_CHAIN_ID]: { address: ALICE } },
}

const nativeTransfer = {
    kind: 'transfer',
    from: ALICE,
    to: BOB,
    assetRef: NATIVE,
    amount: new Decimal(5),
} as const

const fixtures: TransferContractFixtures = {
    context: { scope: fixtureScope() },
    nativeTransfer,
    tokenTransfer: {
        ...nativeTransfer,
        assetRef: TOKEN,
        amount: new Decimal(7),
    },
    assetOptIn: { kind: 'asset-opt-in', account: ALICE, assetRef: TOKEN },
    zeroAddress: `fx${'0'.repeat(40)}`,
    spendable: {
        account: SENDER,
        nativeBalance: BALANCE,
        fee: new Decimal(1000),
        hasReserve: true,
    },
    supportsReplacement: true,
    canChooseFeePreset: true,
    signsMaxFee: true,
    arrange: () => {
        clearFixtureBalances()
        seedFixtureBalance(ALICE, FIXTURE_NATIVE_ASSET_ID, BALANCE)
    },
}

transferContractTests(() => fixtureTransferAdapter, fixtures)

describe('a chain that holds nothing back', () => {
    transferContractTests(
        () => ({
            ...omitOptional<TransferChainAdapter>(
                fixtureTransferAdapter,
                'recipientWarning',
                'holdingReserve',
                'buildReplacement',
                'findBlockingGap',
                'buildGapFill',
                'listApprovals',
                'addressPoisoning',
            ),
            spendableBalance: async input => {
                const { balance, max, reserved } =
                    await fixtureTransferAdapter.spendableBalance(input)
                return { balance, max, reserved }
            },
        }),
        {
            ...fixtures,
            spendable: { ...fixtures.spendable, hasReserve: false },
            supportsReplacement: false,
        },
    )
})
