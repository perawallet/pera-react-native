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

import type { ChainAdapterName } from '@perawallet/wallet-core-chain-contract'
import {
    fixtureCodec,
    fixtureDerivation,
    fixturePlanner,
    fixtureReviewer,
} from '@perawallet/wallet-core-chain-contract/testing'
import {
    fixtureAccountPresentationAdapter,
    fixtureAccountsAdapter,
} from './accounts'
import { fixtureAssetsAdapter } from './assets'
import { fixtureBackupAdapter } from './backup'
import { fixtureCardAdapter } from './card'
import { fixtureDappRequestAdapter } from './connect'
import { fixtureDeeplinkAdapter } from './deeplinks'
import { fixtureDeviceAdapter } from './device'
import { fixtureLedgerAppDriver } from './ledger'
import { fixtureMigrationAdapter } from './migrate'
import { fixtureMultisigAdapter } from './multisig'
import { fixtureNameServiceAdapter } from './names'
import { fixtureCustomNodeAdapter, fixtureNodeEndpointAdapter } from './node'
import { fixtureNodeErrorsAdapter } from './node-errors'
import { fixtureRampAdapter } from './onramp'
import {
    fixtureBroadcasterAdapter,
    fixtureLocalKeySignerAdapter,
    fixtureMessageSignerAdapter,
    fixturePlannerAdapter,
    fixtureReviewerAdapter,
} from './signing'
import { fixtureSwapAdapter } from './swaps'
import {
    fixtureHistoryAdapter,
    fixtureSendFlowAdapter,
    fixtureTransferAdapter,
} from './transactions'

/** One adapter per registry, so a new registry name stops this compiling. */
export const fixtureAdapters = {
    addressCodec: fixtureCodec,
    keyDerivation: fixtureDerivation,
    transactionPlanner: fixturePlanner,
    transactionReviewer: fixtureReviewer,
    accounts: fixtureAccountsAdapter,
    'account-presentation': fixtureAccountPresentationAdapter,
    assets: fixtureAssetsAdapter,
    backup: fixtureBackupAdapter,
    card: fixtureCardAdapter,
    'custom node': fixtureCustomNodeAdapter,
    'node endpoint': fixtureNodeEndpointAdapter,
    'dapp-request': fixtureDappRequestAdapter,
    deeplink: fixtureDeeplinkAdapter,
    device: fixtureDeviceAdapter,
    'ledger app driver': fixtureLedgerAppDriver,
    migration: fixtureMigrationAdapter,
    multisig: fixtureMultisigAdapter,
    'name service': fixtureNameServiceAdapter,
    ramp: fixtureRampAdapter,
    nodeErrors: fixtureNodeErrorsAdapter,
    broadcaster: fixtureBroadcasterAdapter,
    'local-key signer': fixtureLocalKeySignerAdapter,
    'message signer': fixtureMessageSignerAdapter,
    planner: fixturePlannerAdapter,
    reviewer: fixtureReviewerAdapter,
    swap: fixtureSwapAdapter,
    'send flow': fixtureSendFlowAdapter,
    'transaction history': fixtureHistoryAdapter,
    transfer: fixtureTransferAdapter,
} satisfies Readonly<Record<ChainAdapterName, { chainId: string }>>
