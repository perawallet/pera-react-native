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

import { describe } from 'vitest'
import {
    accountPresentationChainAdapters,
    accountsChainAdapters,
} from '@perawallet/wallet-core-accounts'
import { assetsChainAdapters } from '@perawallet/wallet-core-assets'
import {
    addressCodecs,
    keyDerivations,
    transactionPlanners,
    transactionReviewers,
} from '@perawallet/wallet-core-chain-contract'
import { chainModuleContractTests } from '@perawallet/wallet-core-chain-contract/testing'
import {
    customNodeAdapters,
    nodeEndpointAdapters,
} from '@perawallet/wallet-core-chain-shared'
import { dappRequestChainAdapters } from '@perawallet/wallet-core-connections/dappRequest'
import { deeplinkAdapters } from '@perawallet/wallet-core-deeplinks'
import { deviceChainAdapters } from '@perawallet/wallet-core-device'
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
import { evmChainModules } from '../module'
import { testChainContext } from './context'
import { EVM_TEST_CHAINS } from './evm-chains'

describe.each(EVM_TEST_CHAINS)('$row.id module', chain => {
    chainModuleContractTests(evmChainModules[chain.row.id], {
        registries: {
            addressCodec: addressCodecs,
            keyDerivation: keyDerivations,
            transactionPlanner: transactionPlanners,
            transactionReviewer: transactionReviewers,
            accounts: accountsChainAdapters,
            'account-presentation': accountPresentationChainAdapters,
            assets: assetsChainAdapters,
            'custom node': customNodeAdapters,
            'node endpoint': nodeEndpointAdapters,
            'dapp-request': dappRequestChainAdapters,
            deeplink: deeplinkAdapters,
            device: deviceChainAdapters,
            'ledger app driver': ledgerAppDriverRegistry,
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
        without: [
            'backup',
            'card',
            'multisig',
            'migration',
            'custom node',
            'nodeErrors',
            'send flow',
            'planner',
        ],
        makeContext: () => testChainContext({ chain }),
    })
})
