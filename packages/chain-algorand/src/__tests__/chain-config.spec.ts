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

import { afterEach, describe, expect, test } from 'vitest'
import {
    config,
    registerCustomNetworkSource,
    UnconfiguredScopeError,
} from '@perawallet/wallet-core-config'
import { getAlgorandChainConfig } from '../chain-config'
import { algorandScope } from '../network-id'

let unregister: (() => void) | undefined

afterEach(() => {
    unregister?.()
    unregister = undefined
})

describe('getAlgorandChainConfig', () => {
    test.each([
        [
            'mainnet',
            'mainnet-v1.0',
            config.mainnetDispenserUrl,
            config.algodApiKey,
            config.indexerApiKey,
        ],
        [
            'testnet',
            'testnet-v1.0',
            'https://lora.algokit.io/testnet/fund/',
            config.algodApiKey,
            config.indexerApiKey,
        ],
        [
            'betanet',
            'betanet-v1.0',
            'https://lora.algokit.io/betanet/fund/',
            '',
            '',
        ],
    ] as const)(
        '%s flattens its node, explorer, dispenser and tokens',
        (network, genesisId, dispenserUrl, algodToken, indexerToken) => {
            expect(
                getAlgorandChainConfig(algorandScope(network)),
            ).toStrictEqual({
                algodUrl: config[`${network}AlgodUrl`],
                indexerUrl: config[`${network}IndexerUrl`],
                genesisHash: config[`${network}GenesisHash`],
                genesisId,
                explorerUrl: config[`${network}ExplorerUrl`],
                algodToken,
                indexerToken,
                dispenserUrl,
            })
        },
    )

    test('custom is empty while no node is saved', () => {
        expect(getAlgorandChainConfig(algorandScope('custom'))).toStrictEqual({
            algodUrl: '',
            indexerUrl: '',
            genesisHash: '',
            genesisId: '',
            explorerUrl: '',
            algodToken: '',
            indexerToken: '',
            dispenserUrl: '',
        })
    })

    test('custom serves the saved node, with no explorer or dispenser', () => {
        unregister = registerCustomNetworkSource(() => ({
            endpoints: {
                algod: ['http://10.0.0.5:4001'],
                indexer: ['http://10.0.0.5:8980'],
            },
            params: {
                genesisHash: 'hash',
                genesisId: 'dockernet-v1',
                algodToken: 'algod-token',
                indexerToken: 'indexer-token',
            },
        }))

        expect(getAlgorandChainConfig(algorandScope('custom'))).toStrictEqual({
            algodUrl: 'http://10.0.0.5:4001',
            indexerUrl: 'http://10.0.0.5:8980',
            genesisHash: 'hash',
            genesisId: 'dockernet-v1',
            explorerUrl: '',
            algodToken: 'algod-token',
            indexerToken: 'indexer-token',
            dispenserUrl: '',
        })
    })

    test("refuses another chain's scope", () => {
        expect(() =>
            getAlgorandChainConfig({
                chainId: 'ethereum',
                networkId: 'mainnet',
            }),
        ).toThrow(UnconfiguredScopeError)
    })
})
