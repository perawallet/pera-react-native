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

import { describe, expect, it } from 'vitest'
import { buildHdPath } from '@perawallet/wallet-core-chain-contract'
import { descriptorContractTests } from '@perawallet/wallet-core-chain-contract/testing'
import { getAlgorandChainConfig } from '../chain-config'
import { chainModule } from '..'
import { algorandApplicationExplorerUrl } from '../descriptor'

const { descriptor, capabilityDefaults } = chainModule

descriptorContractTests(descriptor, capabilityDefaults)

describe('algorand descriptor', () => {
    it.each(['mainnet', 'testnet', 'betanet'])(
        '%s matches the configured genesis and derives its CAIP-2 id from it',
        networkId => {
            const network = descriptor.networks.find(n => n.id === networkId)
            const { genesisId, genesisHash } = getAlgorandChainConfig({
                chainId: 'algorand',
                networkId,
            })
            const reference = genesisHash
                .replaceAll('+', '-')
                .replaceAll('/', '_')
                .slice(0, 32)

            expect(network?.nativeRef).toEqual({
                family: 'algorand',
                genesisId,
                genesisHash,
            })
            expect(network?.caip2).toBe(`algorand:${reference}`)
        },
    )

    it('makes mainnet and testnet the tier defaults, not betanet', () => {
        expect(
            descriptor.networks.map(n => [n.id, n.tier, n.isDefaultForTier]),
        ).toEqual([
            ['mainnet', 'mainnet', true],
            ['testnet', 'testnet', true],
            ['betanet', 'testnet', false],
        ])
    })

    it('declares Ed25519 and Falcon with their curve, algorithm and derivation', () => {
        const ed25519 = {
            curve: 'ed25519',
            algorithm: 'eddsa',
            derivation: 'bip32-ed25519',
        }

        expect(descriptor.signing.schemes).toEqual([
            ed25519,
            { curve: null, algorithm: 'falcon-1024', derivation: null },
        ])
        expect(descriptor.signing.rawKeySchemes).toEqual([ed25519])
    })

    it('derives BIP32-Ed25519 keys on the Algorand BIP-44 path and has no other path', () => {
        expect(descriptor.signing.hdPaths).toEqual([
            {
                scheme: {
                    curve: 'ed25519',
                    algorithm: 'eddsa',
                    derivation: 'bip32-ed25519',
                },
                purpose: 44,
                coinType: 283,
                segments: [
                    {
                        index: 'account',
                        isHardened: true,
                        walk: { gapLimit: 5, indexLimit: 50 },
                    },
                    { value: 0, isHardened: false },
                    {
                        index: 'keyIndex',
                        isHardened: false,
                        walk: { gapLimit: 5, indexLimit: 20 },
                    },
                ],
            },
        ])
        expect(
            buildHdPath(descriptor.signing.hdPaths[0]!, {
                account: 3,
                keyIndex: 7,
            }),
        ).toBe("m/44'/283'/3'/0/7")
    })

    it('builds explorer links from the configured base', () => {
        expect(descriptor.explorer.transactionUrl('mainnet', 'X')).toBe(
            'https://explorer.perawallet.app/tx/X',
        )
        expect(descriptor.explorer.accountUrl('testnet', 'A')).toBe(
            'https://testnet.explorer.perawallet.app/address/A',
        )
        expect(descriptor.explorer.assetUrl('mainnet', '31566704')).toBe(
            'https://explorer.perawallet.app/asset/31566704',
        )
    })

    it('builds application explorer links, and none for a custom node', () => {
        expect(algorandApplicationExplorerUrl('testnet', '7890')).toBe(
            'https://testnet.explorer.perawallet.app/application/7890',
        )
        expect(algorandApplicationExplorerUrl('custom', '7890')).toBeUndefined()
    })

    it('has no explorer link for a network outside the descriptor', () => {
        expect(descriptor.explorer.accountUrl('custom', 'A')).toBeUndefined()
    })
})
