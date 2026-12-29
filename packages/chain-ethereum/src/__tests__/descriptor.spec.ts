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
import { ethereumModule } from '..'
import { EVM_SIGNING_SCHEME } from '../signing-schemes'

const { descriptor, capabilityDefaults } = ethereumModule

descriptorContractTests(descriptor, capabilityDefaults)

describe('ethereum descriptor', () => {
    it('lists mainnet and sepolia only, each the default of its tier', () => {
        expect(
            descriptor.networks.map(n => [
                n.id,
                n.tier,
                n.isDefaultForTier,
                n.caip2,
                n.nativeRef,
            ]),
        ).toEqual([
            [
                'mainnet',
                'mainnet',
                true,
                'eip155:1',
                { family: 'evm', eip155ChainId: 1 },
            ],
            [
                'sepolia',
                'testnet',
                true,
                'eip155:11155111',
                { family: 'evm', eip155ChainId: 11155111 },
            ],
        ])
    })

    it('declares ECDSA over secp256k1, derived with BIP-32', () => {
        expect(EVM_SIGNING_SCHEME).toEqual({
            curve: 'secp256k1',
            algorithm: 'ecdsa',
            derivation: 'bip32',
        })
        expect(descriptor.signing.schemes).toEqual([EVM_SIGNING_SCHEME])
        expect(descriptor.signing.rawKeySchemes).toEqual([EVM_SIGNING_SCHEME])
    })

    it('derives BIP-32 keys on the Ethereum BIP-44 path', () => {
        expect(descriptor.signing.hdPaths).toEqual([
            {
                scheme: EVM_SIGNING_SCHEME,
                purpose: 44,
                coinType: 60,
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
                account: 0,
                keyIndex: 1,
            }),
        ).toBe("m/44'/60'/0'/0/1")
    })

    it('has an 18-decimal native asset', () => {
        expect(descriptor.nativeAsset.decimals).toBe(18)
    })

    it('states the account-model protocol facts', () => {
        expect(descriptor.protocol).toEqual({
            canChooseFeePreset: true,
            signsMaxFee: true,
            hasAccountNonce: true,
            supportsReplacement: true,
            supportsNativeMultisig: false,
            supportsRekey: false,
            hasTokenApproval: true,
            requiresAssetOptIn: false,
            confirmsOnSubmit: false,
        })
    })

    it('builds Etherscan links for both networks', () => {
        expect(descriptor.explorer.accountUrl('mainnet', '0xA')).toBe(
            'https://etherscan.io/address/0xA',
        )
        expect(descriptor.explorer.transactionUrl('sepolia', '0xT')).toBe(
            'https://sepolia.etherscan.io/tx/0xT',
        )
        expect(descriptor.explorer.assetUrl('mainnet', '0xC')).toBe(
            'https://etherscan.io/token/0xC',
        )
        expect(descriptor.explorer.collectibleUrl('mainnet', '0xC/42')).toBe(
            'https://etherscan.io/nft/0xC/42',
        )
    })

    it('has no explorer link for the native asset or an unlisted network', () => {
        expect(
            descriptor.explorer.assetUrl('mainnet', 'native'),
        ).toBeUndefined()
        expect(descriptor.explorer.accountUrl('goerli', '0xA')).toBeUndefined()
        expect(
            descriptor.explorer.transactionUrl('custom', '0xT'),
        ).toBeUndefined()
    })
})
