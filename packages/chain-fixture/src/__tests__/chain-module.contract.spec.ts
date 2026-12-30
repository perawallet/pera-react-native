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

import {
    accountPresentationChainAdapters,
    accountsChainAdapters,
} from '@perawallet/wallet-core-accounts'
import { assetsChainAdapters } from '@perawallet/wallet-core-assets'
import { backupChainAdapters } from '@perawallet/wallet-core-backup'
import { cardChainAdapters } from '@perawallet/wallet-core-card'
import {
    addressCodecs,
    keyDerivations,
    transactionPlanners,
    transactionReviewers,
    type ChainContext,
} from '@perawallet/wallet-core-chain-contract'
import { chainModuleContractTests } from '@perawallet/wallet-core-chain-contract/testing'
import {
    customNodeAdapters,
    nodeEndpointAdapters,
} from '@perawallet/wallet-core-chain-shared'
import { dappRequestChainAdapters } from '@perawallet/wallet-core-connections'
import { deeplinkAdapters } from '@perawallet/wallet-core-deeplinks'
import { deviceChainAdapters } from '@perawallet/wallet-core-device'
import { migrationChainAdapters } from '@perawallet/wallet-core-migrate'
import { multisigChainAdapters } from '@perawallet/wallet-core-multisig'
import { nameServiceChainAdapters } from '@perawallet/wallet-core-names'
import { rampChainAdapters } from '@perawallet/wallet-core-onramp'
import { nodeErrorAdapters } from '@perawallet/wallet-core-shared'
import {
    broadcasterChainAdapters,
    localKeySignerChainAdapters,
    messageSignerChainAdapters,
    plannerChainAdapters,
    reviewerChainAdapters,
} from '@perawallet/wallet-core-signing'
import { swapChainAdapters } from '@perawallet/wallet-core-swaps'
import {
    historyChainAdapters,
    sendFlowChainAdapters,
    transferChainAdapters,
} from '@perawallet/wallet-core-transactions'
import { ledgerAppDriverRegistry } from '@perawallet/wallet-extension-hardware-wallet'
import { fixtureScope } from '../chain'
import { chainModule } from '../module'

const makeContext = (): ChainContext => ({
    getScope: () => fixtureScope(),
    getEndpoints: () => ({}),
    getPeraBackend: () => ({ baseUrl: '', services: new Set() }),
    timeouts: { readMs: 10_000, submitMs: 30_000 },
    kms: {} as ChainContext['kms'],
})

chainModuleContractTests(chainModule, {
    registries: {
        addressCodec: addressCodecs,
        keyDerivation: keyDerivations,
        transactionPlanner: transactionPlanners,
        transactionReviewer: transactionReviewers,
        accounts: accountsChainAdapters,
        'account-presentation': accountPresentationChainAdapters,
        assets: assetsChainAdapters,
        backup: backupChainAdapters,
        card: cardChainAdapters,
        'custom node': customNodeAdapters,
        'node endpoint': nodeEndpointAdapters,
        'dapp-request': dappRequestChainAdapters,
        deeplink: deeplinkAdapters,
        device: deviceChainAdapters,
        'ledger app driver': ledgerAppDriverRegistry,
        migration: migrationChainAdapters,
        multisig: multisigChainAdapters,
        'name service': nameServiceChainAdapters,
        ramp: rampChainAdapters,
        nodeErrors: nodeErrorAdapters,
        broadcaster: broadcasterChainAdapters,
        'local-key signer': localKeySignerChainAdapters,
        'message signer': messageSignerChainAdapters,
        planner: plannerChainAdapters,
        reviewer: reviewerChainAdapters,
        swap: swapChainAdapters,
        'send flow': sendFlowChainAdapters,
        'transaction history': historyChainAdapters,
        transfer: transferChainAdapters,
    },
    without: [],
    makeContext,
})
