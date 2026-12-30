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
import {
    PeraAssetType,
    PeraAssetVerificationTier,
    type AssetPriceAnswer,
    type AssetsChainAdapter,
    type PeraAsset,
} from '@perawallet/wallet-core-assets'
import type {
    AssetRef,
    ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import {
    assertFixtureScope,
    FIXTURE_CHAIN_ID,
    FIXTURE_NATIVE_ASSET_ID,
} from '../chain'
import type { Complete } from '../complete'
import { fixtureDescriptor } from '../descriptor'
import {
    findOnFixtureNode,
    requestFixtureNode,
    type FixtureNodeAsset,
    type FixtureNodeSearch,
} from '../node-client'

const { symbol, name, decimals } = fixtureDescriptor.nativeAsset

const nativeAsset: PeraAsset = {
    assetId: FIXTURE_NATIVE_ASSET_ID,
    name,
    unitName: symbol,
    decimals,
    totalSupply: new Decimal('1000000000000000'),
    creator: { address: '' },
}

/** What `syncAssets` and `getAssetMetadata` have persisted, by asset id. */
export const fixtureAssetRows = new Map<string, PeraAsset>()

const assertFixtureRefs = (refs: AssetRef[], scope: ChainScope): void => {
    assertFixtureScope(scope)
    if (refs.some(ref => ref.chainId !== FIXTURE_CHAIN_ID)) {
        throw new Error('Not a fixturehex asset')
    }
}

const toAsset = (node: FixtureNodeAsset): PeraAsset => ({
    assetId: node.id,
    name: node.name,
    unitName: node.unitName,
    decimals: node.decimals,
    totalSupply: new Decimal(node.totalSupply),
    creator: { address: node.creator },
    peraMetadata: {
        isDeleted: false,
        verificationTier: PeraAssetVerificationTier.unverified,
        type: PeraAssetType.standard_asset,
    },
})

const readAsset = (assetId: string) =>
    requestFixtureNode<FixtureNodeAsset>(`/assets/${assetId}`)

const findAsset = (assetId: string) =>
    findOnFixtureNode<FixtureNodeAsset>(`/assets/${assetId}`)

const fetchOnChain = async (
    ref: AssetRef,
    scope: ChainScope,
): Promise<PeraAsset> => {
    assertFixtureRefs([ref], scope)
    return toAsset(await readAsset(ref.assetId))
}

const metadataOf = async (
    ref: AssetRef,
    scope: ChainScope,
): Promise<PeraAsset> => {
    assertFixtureRefs([ref], scope)
    if (ref.assetId === FIXTURE_NATIVE_ASSET_ID) return nativeAsset
    const asset = await fetchOnChain(ref, scope)
    fixtureAssetRows.set(asset.assetId, asset)
    return asset
}

const priceOf = async (ref: AssetRef): Promise<AssetPriceAnswer[]> => {
    const node = await findAsset(ref.assetId)
    if (!node) return []
    return [
        node.usdPrice === null
            ? { assetRef: ref, usdPrice: null }
            : { assetRef: ref, usdPrice: new Decimal(node.usdPrice) },
    ]
}

export const fixtureAssetsAdapter: Complete<AssetsChainAdapter> = {
    chainId: FIXTURE_CHAIN_ID,
    priceProvider: 'pera',
    maxPriceIdsPerRequest: 100,
    getNativeAsset: () => nativeAsset,
    syncAssets: async (refs, scope) => {
        assertFixtureRefs(refs, scope)
        await Promise.all(refs.map(ref => metadataOf(ref, scope)))
    },
    fetchAssetVerdicts: async (refs, scope) => {
        assertFixtureRefs(refs, scope)
        const known = await Promise.all(refs.map(ref => findAsset(ref.assetId)))
        return new Map(
            known.flatMap(node =>
                node ? [[node.id, { type: PeraAssetType.standard_asset }]] : [],
            ),
        )
    },
    getAssetMetadata: metadataOf,
    findCollectibleMetadata: async (ref, scope) => {
        assertFixtureRefs([ref], scope)
        const node = await findAsset(ref.assetId)
        const isCollectible = node?.decimals === 0 && node.totalSupply === '1'
        return node && isCollectible ? toAsset(node) : null
    },
    fetchOnChainAsset: fetchOnChain,
    fetchOnChainTotalSupply: async (ref, scope) =>
        (await fetchOnChain(ref, scope)).totalSupply,
    fetchAssetAuthorities: async (ref, scope) => {
        assertFixtureRefs([ref], scope)
        return {
            hasFreeze: false,
            hasClawback: false,
            freezeAddress: null,
            clawbackAddress: null,
        }
    },
    search: async ({ query }, scope) => {
        assertFixtureScope(scope)
        const { assets } = await requestFixtureNode<FixtureNodeSearch>(
            `/assets?query=${encodeURIComponent(query)}`,
        )
        return { results: assets.map(toAsset), nextCursor: undefined }
    },
    getPrices: async (refs, scope) => {
        assertFixtureRefs(refs, scope)
        return (await Promise.all(refs.map(priceOf))).flat()
    },
    getPriceHistory: async (ref, _period, scope) => {
        assertFixtureRefs([ref], scope)
        const { usdPrice } = await readAsset(ref.assetId)
        return usdPrice === null
            ? []
            : [{ timestamp: 0, usdPrice: new Decimal(usdPrice) }]
    },
    chainData: {
        encode: asset =>
            asset.creator.address
                ? { family: 'fixture', issuer: asset.creator.address }
                : null,
        decode: data => ({
            creator: {
                address: data.family === 'fixture' ? data.issuer : '',
            },
        }),
    } satisfies Complete<NonNullable<AssetsChainAdapter['chainData']>>,
    isAssetTrackable: (_asset, usdPrice) => usdPrice !== null,
}
