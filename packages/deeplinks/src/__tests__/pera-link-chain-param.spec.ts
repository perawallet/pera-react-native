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

// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { addressCodecs } from '@perawallet/wallet-core-chain-contract'
import { deeplinkAdapters } from '../chain-adapter'
import { DeeplinkType, linkTargetOf } from '../links'
import { parsePerawalletAppUri } from '../new-parser'
import { parseDeeplink } from '../parser'
import { PERA_LINK_CHAIN_ID, peraLinkChainFailure } from '../pera-link-chain'
import {
    EVM_LINK_CAIP2,
    EVM_LINK_CHAIN_ID,
    EVM_LINK_L2_CAIP2,
    EVM_LINK_L2_CHAIN_ID,
    EVM_LINK_TESTNET_CAIP2,
    PERA_LINK_TESTNET_CAIP2,
    registerPeraLinkChains,
} from './peraLinkChain'

const ALGORAND_ADDRESS =
    '5CYNWZY5JO7RWAPEQLWOTDULMDSSKJ55PHXNRTGZXUR62B7PR7JIDJGHEA'
const EVM_ADDRESS = '0x52908400098527886E0F7030069857D2E4169EE7'
const ERC20 = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const UNKNOWN_CAIP2 = 'eip155:999999'

describe('Pera links with chain=', () => {
    beforeEach(() => {
        registerPeraLinkChains()
    })

    afterEach(() => {
        addressCodecs.reset()
        deeplinkAdapters.reset()
        getProvider().chains.reset()
    })

    it('adds a contact on the chain the link names', () => {
        const link = parseDeeplink(
            `perawallet://app/add-contact/?chain=${EVM_LINK_CAIP2}&address=${EVM_ADDRESS}&label=Vitalik`,
        )

        expect(link).toEqual({
            type: DeeplinkType.ADD_CONTACT,
            sourceUrl: expect.any(String),
            target: { chainId: EVM_LINK_CHAIN_ID, networkId: 'mainnet' },
            address: EVM_ADDRESS,
            label: 'Vitalik',
        })
    })

    it('reads a link without chain as Algorand, so a 0x address is rejected', () => {
        expect(
            parseDeeplink(
                `perawallet://app/add-contact/?address=${EVM_ADDRESS}&label=Vitalik`,
            ),
        ).toBeNull()
    })

    it("reads the asset id through the target chain's adapter", () => {
        const link = parseDeeplink(
            `perawallet://app/asset-detail/?chain=${EVM_LINK_CAIP2}&address=${EVM_ADDRESS}&assetId=${ERC20}`,
        )

        expect(link?.type).toBe(DeeplinkType.ASSET_DETAIL)
        if (link?.type === DeeplinkType.ASSET_DETAIL) {
            expect(link.assetRef).toEqual({
                chainId: EVM_LINK_CHAIN_ID,
                assetId: ERC20,
            })
        }
    })

    it("reads the asset id on a chain that shares another chain's adapter", () => {
        const link = parseDeeplink(
            `perawallet://app/asset-detail/?chain=${EVM_LINK_L2_CAIP2}&address=${EVM_ADDRESS}&assetId=${ERC20}`,
        )

        expect(link).toEqual({
            type: DeeplinkType.ASSET_DETAIL,
            sourceUrl: expect.any(String),
            target: { chainId: EVM_LINK_L2_CHAIN_ID, networkId: 'mainnet' },
            address: EVM_ADDRESS,
            assetRef: { chainId: EVM_LINK_L2_CHAIN_ID, assetId: ERC20 },
        })
    })

    describe("on a chain that shares another chain's adapter", () => {
        const BASE_TARGET = {
            chainId: EVM_LINK_L2_CHAIN_ID,
            networkId: 'mainnet',
        }
        const BASE_TOKEN = { chainId: EVM_LINK_L2_CHAIN_ID, assetId: ERC20 }

        it('pays a token on that chain', () => {
            expect(
                parseDeeplink(
                    `perawallet://app/asset-transfer/?chain=${EVM_LINK_L2_CAIP2}&receiverAddress=${EVM_ADDRESS}&assetId=${ERC20}&amount=1000000`,
                ),
            ).toMatchObject({
                type: DeeplinkType.TRANSFER,
                target: BASE_TARGET,
                receiverAddress: EVM_ADDRESS,
                assetRef: BASE_TOKEN,
            })
        })

        it('opts in to a token on that chain', () => {
            expect(
                parseDeeplink(
                    `perawallet://app/asset-opt-in/?chain=${EVM_LINK_L2_CAIP2}&assetId=${ERC20}&address=${EVM_ADDRESS}`,
                ),
            ).toMatchObject({
                type: DeeplinkType.ASSET_OPT_IN,
                target: BASE_TARGET,
                assetRef: BASE_TOKEN,
            })
        })

        it('keeps both swap tokens on that chain', () => {
            expect(
                parseDeeplink(
                    `perawallet://app/swap/?chain=${EVM_LINK_L2_CAIP2}&address=${EVM_ADDRESS}&assetInId=${ERC20}&assetOutId=${EVM_ADDRESS}`,
                ),
            ).toMatchObject({
                type: DeeplinkType.SWAP,
                target: BASE_TARGET,
                assetInRef: BASE_TOKEN,
                assetOutRef: {
                    chainId: EVM_LINK_L2_CHAIN_ID,
                    assetId: EVM_ADDRESS,
                },
            })
        })
    })

    it('opens the native asset of the chain the link names when assetId is absent', () => {
        const link = parseDeeplink(
            `perawallet://app/asset-detail/?chain=${EVM_LINK_CAIP2}&address=${EVM_ADDRESS}`,
        )

        expect(link).toEqual({
            type: DeeplinkType.ASSET_DETAIL,
            sourceUrl: expect.any(String),
            target: { chainId: EVM_LINK_CHAIN_ID, networkId: 'mainnet' },
            address: EVM_ADDRESS,
            assetRef: undefined,
        })
    })

    describe('with a transactionId', () => {
        const HASH = `0x${'ab'.repeat(32)}`

        it('opens that transaction, keeping the token the link names', () => {
            const link = parseDeeplink(
                `perawallet://app/asset-detail/?chain=${EVM_LINK_CAIP2}&address=${EVM_ADDRESS}&assetId=${ERC20}&transactionId=${HASH}`,
            )

            expect(link).toEqual({
                type: DeeplinkType.TRANSACTION_DETAIL,
                sourceUrl: expect.any(String),
                target: { chainId: EVM_LINK_CHAIN_ID, networkId: 'mainnet' },
                address: EVM_ADDRESS,
                transactionId: HASH,
                assetRef: { chainId: EVM_LINK_CHAIN_ID, assetId: ERC20 },
            })
        })

        it('leaves assetRef absent without assetId', () => {
            const link = parseDeeplink(
                `perawallet://app/asset-detail/?chain=${EVM_LINK_CAIP2}&address=${EVM_ADDRESS}&transactionId=${HASH}`,
            )

            expect(link).toMatchObject({
                type: DeeplinkType.TRANSACTION_DETAIL,
                transactionId: HASH,
                assetRef: undefined,
            })
        })

        it('falls back to the asset detail when transactionId is empty', () => {
            const link = parseDeeplink(
                `perawallet://app/asset-detail/?chain=${EVM_LINK_CAIP2}&address=${EVM_ADDRESS}&transactionId=`,
            )

            expect(link?.type).toBe(DeeplinkType.ASSET_DETAIL)
        })

        it('rejects an asset id the chain does not spell', () => {
            expect(
                parsePerawalletAppUri(
                    `perawallet://app/asset-detail/?chain=${EVM_LINK_CAIP2}&address=${EVM_ADDRESS}&assetId=31566704&transactionId=${HASH}`,
                ),
            ).toBeNull()
        })
    })

    it('reads an encoded chain and a lowercase address on a native asset-detail link', () => {
        const address = EVM_ADDRESS.toLowerCase()
        const link = parseDeeplink(
            `perawallet://app/asset-detail/?chain=${encodeURIComponent(EVM_LINK_CAIP2)}&address=${address}`,
        )

        expect(link).toEqual({
            type: DeeplinkType.ASSET_DETAIL,
            sourceUrl: expect.any(String),
            target: { chainId: EVM_LINK_CHAIN_ID, networkId: 'mainnet' },
            address,
            assetRef: undefined,
        })
    })

    it('targets the testnet a native asset-detail link names', () => {
        const link = parseDeeplink(
            `perawallet://app/asset-detail/?chain=${EVM_LINK_TESTNET_CAIP2}&address=${EVM_ADDRESS}`,
        )

        expect(link?.type).toBe(DeeplinkType.ASSET_DETAIL)
        expect(link && linkTargetOf(link)).toEqual({
            chainId: EVM_LINK_CHAIN_ID,
            networkId: 'sepolia',
        })
    })

    it("doesn't open an asset the target chain can't spell", () => {
        expect(
            parseDeeplink(
                `perawallet://app/asset-detail/?chain=${EVM_LINK_CAIP2}&address=${EVM_ADDRESS}&assetId=31566704`,
            )?.type,
        ).toBe(DeeplinkType.HOME)
    })

    it('targets the network an Algorand CAIP-2 names', () => {
        const link = parseDeeplink(
            `perawallet://app/account-detail/?chain=${PERA_LINK_TESTNET_CAIP2}&address=${ALGORAND_ADDRESS}`,
        )

        expect(link && linkTargetOf(link)).toEqual({
            chainId: PERA_LINK_CHAIN_ID,
            networkId: 'testnet',
        })
    })

    it.each([
        `perawallet://app/add-contact/?chain=${UNKNOWN_CAIP2}&address=${EVM_ADDRESS}`,
        `https://perawallet.app/qr/perawallet/app/asset-transfer/?chain=${UNKNOWN_CAIP2}&receiverAddress=${EVM_ADDRESS}`,
        `perawallet://app/swap/?chain=`,
    ])('reports an unknown CAIP-2 as unsupported-network: %s', url => {
        expect(parseDeeplink(url)).toBeNull()
        expect(peraLinkChainFailure(url)).toBe('unsupported-network')
    })

    it('reads a switched-off chain like any other, as only its Pera backend is off', () => {
        const url = `perawallet://app/account-detail/?chain=${EVM_LINK_CAIP2}&address=${EVM_ADDRESS}`
        const switchedOn = parseDeeplink(url)
        expect(switchedOn).not.toBeNull()
        getProvider().chains.setCapabilityOverrides(() => ({
            chainEnabled: { [EVM_LINK_CHAIN_ID]: false },
        }))

        expect(parseDeeplink(url)).toEqual(switchedOn)
        expect(peraLinkChainFailure(url)).toBeUndefined()
    })

    it.each([
        `perawallet://app/keyreg/?chain=${EVM_LINK_CAIP2}&senderAddress=${ALGORAND_ADDRESS}`,
        `perawallet://app/shared-account-import/?chain=${UNKNOWN_CAIP2}&address=${ALGORAND_ADDRESS}`,
        `perawallet://app/asset-inbox/?chain=${EVM_LINK_CAIP2}&address=${ALGORAND_ADDRESS}`,
        `perawallet://${ALGORAND_ADDRESS}?chain=${EVM_LINK_CAIP2}`,
    ])('keeps Algorand-only links on Algorand whatever chain says: %s', url => {
        const link = parseDeeplink(url)

        expect(link && linkTargetOf(link)).toEqual({
            chainId: PERA_LINK_CHAIN_ID,
        })
        expect(peraLinkChainFailure(url)).toBeUndefined()
    })

    it('carries the locked note whatever chain an asset-transfer link names', () => {
        const link = parseDeeplink(
            `perawallet://app/asset-transfer/?chain=${EVM_LINK_CAIP2}&receiverAddress=${EVM_ADDRESS}&amount=1&xnote=locked`,
        )

        expect(link).toMatchObject({
            type: DeeplinkType.TRANSFER,
            target: { chainId: EVM_LINK_CHAIN_ID },
            chainData: { family: 'algorand', xnote: 'locked' },
        })
    })

    it('leaves a chain-agnostic path alone', () => {
        const url = `perawallet://app/discover-path/?chain=${UNKNOWN_CAIP2}&path=tokens`

        expect(parseDeeplink(url)?.type).toBe(DeeplinkType.DISCOVER_PATH)
        expect(peraLinkChainFailure(url)).toBeUndefined()
    })
})
