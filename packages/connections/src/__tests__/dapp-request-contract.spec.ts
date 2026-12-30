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

import { fixtureScope } from '@perawallet/wallet-core-chain-fixture/chain'
import { omitOptional } from '@perawallet/wallet-core-chain-fixture/complete'
import { fixtureDappRequestAdapter } from '@perawallet/wallet-core-chain-fixture/connect'
import type { DappRequestChainAdapter } from '../dappRequest'
import { dappRequestContractTests } from './dapp-request-contract'

const fixtures = {
    overCapTransactionParams: {
        txns: Array.from({ length: 17 }, () => 'transaction'),
    },
    disclosed: { scope: fixtureScope('testnet'), reportedAs: 'testnet' },
    undisclosed: { scope: fixtureScope('custom') },
}

dappRequestContractTests(() => fixtureDappRequestAdapter, {
    ...fixtures,
    walletConnect: { networkWithCaip2: 'testnet', v1ChainId: 9999 },
})

const minimalAdapter: DappRequestChainAdapter = {
    ...omitOptional<DappRequestChainAdapter>(
        fixtureDappRequestAdapter,
        'emptySignaturesFor',
        'sendTransaction',
        'sendBatch',
        'nodeReads',
        'validateMessagePayload',
    ),
    walletConnect: omitOptional<DappRequestChainAdapter['walletConnect']>(
        fixtureDappRequestAdapter.walletConnect,
        'toWireErrorCode',
        'v1',
        'v2',
    ),
}

dappRequestContractTests(() => minimalAdapter, {
    ...fixtures,
    walletConnect: { networkWithCaip2: 'testnet' },
})
