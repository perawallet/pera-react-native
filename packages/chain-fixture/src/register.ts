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
import { fixtureAdapters } from './adapters'

export const registerChain = (_ctx: ChainContext): void => {
    addressCodecs.register(fixtureAdapters.addressCodec)
    keyDerivations.register(fixtureAdapters.keyDerivation)
    transactionPlanners.register(fixtureAdapters.transactionPlanner)
    transactionReviewers.register(fixtureAdapters.transactionReviewer)
    accountsChainAdapters.register(fixtureAdapters.accounts)
    accountPresentationChainAdapters.register(
        fixtureAdapters['account-presentation'],
    )
    assetsChainAdapters.register(fixtureAdapters.assets)
    backupChainAdapters.register(fixtureAdapters.backup)
    cardChainAdapters.register(fixtureAdapters.card)
    customNodeAdapters.register(fixtureAdapters['custom node'])
    nodeEndpointAdapters.register(fixtureAdapters['node endpoint'])
    dappRequestChainAdapters.register(fixtureAdapters['dapp-request'])
    deeplinkAdapters.register(fixtureAdapters.deeplink)
    deviceChainAdapters.register(fixtureAdapters.device)
    ledgerAppDriverRegistry.register(fixtureAdapters['ledger app driver'])
    migrationChainAdapters.register(fixtureAdapters.migration)
    multisigChainAdapters.register(fixtureAdapters.multisig)
    nameServiceChainAdapters.register(fixtureAdapters['name service'])
    rampChainAdapters.register(fixtureAdapters.ramp)
    nodeErrorAdapters.register(fixtureAdapters.nodeErrors)
    broadcasterChainAdapters.register(fixtureAdapters.broadcaster)
    localKeySignerChainAdapters.register(fixtureAdapters['local-key signer'])
    messageSignerChainAdapters.register(fixtureAdapters['message signer'])
    plannerChainAdapters.register(fixtureAdapters.planner)
    reviewerChainAdapters.register(fixtureAdapters.reviewer)
    swapChainAdapters.register(fixtureAdapters.swap)
    sendFlowChainAdapters.register(fixtureAdapters['send flow'])
    historyChainAdapters.register(fixtureAdapters['transaction history'])
    transferChainAdapters.register(fixtureAdapters.transfer)
}
