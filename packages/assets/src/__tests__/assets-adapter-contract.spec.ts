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

import { vi } from 'vitest'
import { Decimal } from 'decimal.js'
import { http, HttpResponse } from 'msw'
import {
    fixtureAssetRows,
    fixtureAssetsAdapter,
} from '@perawallet/wallet-core-chain-fixture/assets'
import {
    FIXTURE_CHAIN_ID,
    FIXTURE_NATIVE_ASSET_ID,
    FIXTURE_TOKEN_ID,
    fixtureScope,
} from '@perawallet/wallet-core-chain-fixture/chain'
import { omitOptional } from '@perawallet/wallet-core-chain-fixture/complete'
import {
    FIXTURE_NODE_URL,
    type FixtureNodeAsset,
} from '@perawallet/wallet-core-chain-fixture/node-client'
import type { AssetsChainAdapter } from '../chain-adapter'
import type { PeraAsset } from '../models'
import {
    assetChainDataContractTests,
    assetMetadataContractTests,
    assetPriceContractTests,
    type AssetMetadataContractFixtures,
} from './assets-adapter-contract'

// The barrel reaches the app's provider, whose real keystore can't load here.
vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({}),
    getKeystoreStore: () => ({}),
}))

const scope = fixtureScope()
const UNPRICED_ID = 'token-2'

const nodeAsset = (id: string, usdPrice: string | null): FixtureNodeAsset => ({
    id,
    name: 'Token',
    unitName: 'TKN',
    decimals: 2,
    totalSupply: '18446744073709551615',
    creator: 'CREATOR',
    usdPrice,
})

const NODE_ASSETS: Record<string, FixtureNodeAsset> = {
    [FIXTURE_NATIVE_ASSET_ID]: nodeAsset(FIXTURE_NATIVE_ASSET_ID, '0.25'),
    [FIXTURE_TOKEN_ID]: nodeAsset(FIXTURE_TOKEN_ID, '1.0001'),
    [UNPRICED_ID]: nodeAsset(UNPRICED_ID, null),
}

const handlers = [
    http.get(`${FIXTURE_NODE_URL}/assets`, () =>
        HttpResponse.json({ assets: [NODE_ASSETS[FIXTURE_TOKEN_ID]] }),
    ),
    http.get(`${FIXTURE_NODE_URL}/assets/:id`, ({ params }) => {
        const asset = NODE_ASSETS[String(params.id)]
        return asset
            ? HttpResponse.json(asset)
            : new HttpResponse(null, { status: 404 })
    }),
]

const metadata: AssetMetadataContractFixtures = {
    scope,
    nativeAssetId: FIXTURE_NATIVE_ASSET_ID,
    token: { assetId: FIXTURE_TOKEN_ID, unitName: 'TKN', decimals: 2 },
    handlers,
    persistedIds: () => [...fixtureAssetRows.keys()],
}

const emptied = (adapter: AssetsChainAdapter): AssetsChainAdapter => {
    fixtureAssetRows.clear()
    return adapter
}

assetMetadataContractTests(() => emptied(fixtureAssetsAdapter), {
    ...metadata,
    tokenAuthorities: {
        hasFreeze: false,
        hasClawback: false,
        freezeAddress: null,
        clawbackAddress: null,
    },
    search: { query: 'tkn', hitAssetIds: [FIXTURE_TOKEN_ID] },
})

assetMetadataContractTests(
    () =>
        emptied(
            omitOptional<AssetsChainAdapter>(
                fixtureAssetsAdapter,
                'fetchAssetAuthorities',
                'search',
            ),
        ),
    metadata,
    'no authorities or search',
)

assetPriceContractTests(() => fixtureAssetsAdapter, {
    scope,
    priced: {
        assetRef: { chainId: FIXTURE_CHAIN_ID, assetId: FIXTURE_TOKEN_ID },
        usdPrice: new Decimal('1.0001'),
    },
    unpriced: { chainId: FIXTURE_CHAIN_ID, assetId: UNPRICED_ID },
    nativeUsdPrice: new Decimal('0.25'),
    handlers,
})

const issued: PeraAsset = {
    assetId: FIXTURE_TOKEN_ID,
    name: 'Token',
    unitName: 'TKN',
    decimals: 2,
    totalSupply: new Decimal(1000),
    creator: { address: 'CREATOR' },
}

assetChainDataContractTests(() => fixtureAssetsAdapter, {
    stored: [issued],
    nothingToStore: fixtureAssetsAdapter.getNativeAsset(),
})
