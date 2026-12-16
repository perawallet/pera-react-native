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

import { http, HttpResponse, type RequestHandler } from 'msw'
import {
    ASSETS_PATH,
    CHART_PATH,
    nftHoldingsPath,
    NFTS_PATH,
    TOKEN_SEARCH_PATH,
    whitelistPath,
} from './endpoints'
import type {
    AssetItemResponse,
    ChartPointResponse,
    NftItemResponse,
    WhitelistItemResponse,
} from './schema'
import { evmChainOfEip155Id } from '../../chains/table'

export type PeraEvmAssetFixtures = {
    /** Defaults to every host. */
    baseUrl?: string
    /**
     * Listed tokens keyed by EIP-155 chain id; a chain left out lists only
     * its native coin. A number fails every whitelist read with that status.
     */
    whitelist?: Record<number, WhitelistItemResponse[]> | number
    /**
     * Keyed by lowercase CAIP-19 id; an id left out answers as unknown. A
     * number fails every metadata read with that status.
     */
    assets?: Record<string, AssetItemResponse> | number
    /**
     * NFT holdings pages keyed by lowercase address; an address left out
     * holds none. A number fails every holdings read with that status; 503,
     * 429 and 422 carry the backend's error codes.
     */
    nftHoldings?: Record<string, NftItemResponse[][]> | number
    /**
     * NFT metadata keyed by lowercase CAIP-19 id; an id left out answers
     * `unknownNftItem`. A number fails every metadata read with that status.
     */
    nfts?: Record<string, NftItemResponse> | number
    /**
     * Price charts keyed by lowercase CAIP-19 id, whatever the period; an id
     * left out answers 404 `chart_not_found`. A number fails every chart read
     * with that status.
     */
    charts?: Record<string, ChartPointResponse[]> | number
    /**
     * Token search pages, whatever the query; none by default. A number fails
     * every search with that status.
     */
    tokenSearch?: AssetItemResponse[][] | number
}

const BAYC = '0xbc4ca0eda7647a8ab7c2061c2e118a18a936f13d'

/** A held ERC-721 on Ethereum mainnet, as the NFT holdings endpoint lists it. */
export const evmNftItem = (
    overrides: Partial<NftItemResponse> = {},
): NftItemResponse => ({
    asset_id: `eip155:1/erc721:${BAYC}/1234`,
    standard: 'erc721',
    token_id: '1234',
    balance: '1',
    name: 'Bored Ape #1234',
    description: 'An ape.',
    collection: {
        address: BAYC,
        name: 'Bored Ape Yacht Club',
        symbol: 'BAYC',
        verification_tier: 'verified',
    },
    primary_image: {
        url: 'https://nft-cdn.alchemy.com/eth-mainnet/bayc/1234.png',
        preview_url:
            'https://nft-cdn.alchemy.com/eth-mainnet/bayc/1234-preview.png',
    },
    media: [
        {
            url: 'https://nft-cdn.alchemy.com/eth-mainnet/bayc/1234.png',
            preview_url:
                'https://nft-cdn.alchemy.com/eth-mainnet/bayc/1234-preview.png',
            mime_type: 'image/png',
        },
    ],
    traits: [{ trait_type: 'Background', value: 'Orange' }],
    acquired_at: null,
    explorer_url: `https://etherscan.io/nft/${BAYC}/1234`,
    cross_chain_asset_group: null,
    ...overrides,
})

const NFT_CURSOR = /^page:(\d+)$/
const SEARCH_CURSOR = /^search-(\d+)$/

/**
 * How the backend answers a token it has no metadata for: a blank item, never
 * null. Standard, contract and token id come from the CAIP-19 id.
 */
export const unknownNftItem = (caip19: string): NftItemResponse => {
    const [, standard = '', contract = '', tokenId = ''] =
        /^eip155:\d+\/(erc721|erc1155):(0x[0-9a-f]{40})\/(\d+)$/.exec(caip19) ??
        []
    return {
        asset_id: caip19,
        standard: standard === 'erc1155' ? 'erc1155' : 'erc721',
        token_id: tokenId,
        balance: null,
        name: null,
        description: null,
        collection: {
            address: contract,
            name: null,
            symbol: null,
            verification_tier: 'unverified',
        },
        primary_image: null,
        media: [],
        traits: [],
        acquired_at: null,
        explorer_url: null,
        cross_chain_asset_group: null,
    }
}

/** How the backend answers an id it has no metadata for; its type comes from the CAIP-19 namespace. */
export const unknownAssetItem = (caip19: string): AssetItemResponse => ({
    asset_id: caip19,
    type: caip19.includes('/slip44:') ? 'native' : 'erc20',
    name: null,
    unit_name: null,
    fraction_decimals: null,
    logo: null,
    usd_value: null,
    last_24_hours_usd_price_change_percentage: null,
    is_verified: false,
    verification_tier: 'unverified',
    explorer_url: null,
})

/** The whitelist's leading native row for an EIP-155 chain. */
export const nativeWhitelistItem = (
    eip155ChainId: number,
    slip44 = evmChainOfEip155Id(eip155ChainId)?.chain.row.nativeAsset.slip44 ??
        '60',
): WhitelistItemResponse => ({
    asset_id: `eip155:${eip155ChainId}/slip44:${slip44}`,
    type: 'native',
    name: 'Ether',
    unit_name: 'ETH',
    fraction_decimals: 18,
    logo: null,
    usd_value: null,
    last_24_hours_usd_price_change_percentage: null,
    is_verified: true,
    verification_tier: 'verified',
    explorer_url: null,
    is_swappable: true,
    is_fundable: true,
})

const failWith = (status: number) => HttpResponse.json({}, { status })

const NFT_ERROR_BODIES: Record<number, { error: string; code: string }> = {
    503: { error: 'Upstream unavailable', code: 'upstream_unavailable' },
    429: { error: 'Upstream rate limited', code: 'upstream_rate_limited' },
    422: { error: 'NFTs not supported', code: 'nft_not_supported' },
}

// The NFT routes answer `{ error, code }` for the failures the app tells apart.
const failNftWith = (status: number) =>
    HttpResponse.json(NFT_ERROR_BODIES[status] ?? {}, { status })

const INTEGRITY_BYPASS_VALUE = 'DEVELOPMENT_AND_STAGING_ONLY'

const hasIntegrityToken = (headers: Headers): boolean =>
    Boolean(headers.get('x-app-integrity-token')) ||
    /^Bearer\s+\S+$/i.test(headers.get('authorization') ?? '') ||
    headers.get('x-bypass-integrity') === INTEGRITY_BYPASS_VALUE

/**
 * The backend's guard on every EVM route: 401 without an API key, 403 without
 * an app-integrity token or the staging bypass. A request that skips
 * queryClient or `buildIntegrityHeadersWhenReady` fails here as it would there.
 */
export const rejectUnauthenticated = (request: Request) => {
    if (!request.headers.get('x-api-key')) {
        return HttpResponse.json({ detail: 'Unauthorized' }, { status: 401 })
    }
    if (!hasIntegrityToken(request.headers)) {
        return HttpResponse.json(
            {
                error: 'App integrity token required',
                code: 'APP_INTEGRITY_TOKEN_REQUIRED',
            },
            { status: 403 },
        )
    }
    return undefined
}

/** The Pera backend's EVM whitelist and v4 asset metadata endpoints. */
export const peraEvmAssetHandlers = ({
    baseUrl = '*',
    whitelist = {},
    assets = {},
    nftHoldings = {},
    nfts = {},
    charts = {},
    tokenSearch = [[]],
}: PeraEvmAssetFixtures = {}): RequestHandler[] => {
    const base = baseUrl.replace(/\/+$/, '')
    return [
        http.get(
            `${base}${whitelistPath(':chainId')}`,
            ({ request, params }) => {
                const refused = rejectUnauthenticated(request)
                if (refused) return refused
                if (typeof whitelist === 'number') return failWith(whitelist)
                const chainId = Number(params.chainId)
                return HttpResponse.json({
                    results: whitelist[chainId] ?? [
                        nativeWhitelistItem(chainId),
                    ],
                })
            },
        ),
        http.post(`${base}${ASSETS_PATH}`, async ({ request }) => {
            const refused = rejectUnauthenticated(request)
            if (refused) return refused
            if (typeof assets === 'number') return failWith(assets)
            const { ids } = (await request.json()) as { ids: string[] }
            // The backend answers every id lowercased.
            return HttpResponse.json({
                results: ids.map(id => {
                    const caip19 = id.toLowerCase()
                    return {
                        ...(assets[caip19] ?? unknownAssetItem(caip19)),
                        asset_id: caip19,
                    }
                }),
            })
        }),
        http.get(
            `${base}${nftHoldingsPath(':chainId', ':address')}`,
            ({ request, params }) => {
                const refused = rejectUnauthenticated(request)
                if (refused) return refused
                if (typeof nftHoldings === 'number') {
                    return failNftWith(nftHoldings)
                }
                const listed = nftHoldings[String(params.address).toLowerCase()]
                const pages = listed?.length ? listed : [[]]
                const cursor = new URL(request.url).searchParams.get('cursor')
                const index =
                    cursor === null
                        ? 0
                        : Number(NFT_CURSOR.exec(cursor)?.[1] ?? NaN)
                const results = pages[index]
                if (!results) {
                    return HttpResponse.json(
                        { error: 'Invalid cursor', code: 'invalid_cursor' },
                        { status: 404 },
                    )
                }
                const nextUrl = new URL(request.url)
                nextUrl.searchParams.set('cursor', `page:${index + 1}`)
                return HttpResponse.json({
                    next: index + 1 < pages.length ? nextUrl.toString() : null,
                    previous: null,
                    results,
                })
            },
        ),
        http.get(`${base}${TOKEN_SEARCH_PATH}`, ({ request }) => {
            const refused = rejectUnauthenticated(request)
            if (refused) return refused
            if (typeof tokenSearch === 'number') return failWith(tokenSearch)
            const cursor = new URL(request.url).searchParams.get('cursor')
            const index =
                cursor === null ? 0 : Number(SEARCH_CURSOR.exec(cursor)?.[1])
            const results = tokenSearch[index]
            if (!results) {
                return HttpResponse.json(
                    { error: 'Invalid cursor', code: 'invalid_cursor' },
                    { status: 422 },
                )
            }
            return HttpResponse.json({
                next:
                    index + 1 < tokenSearch.length
                        ? `search-${index + 1}`
                        : null,
                previous: null,
                results,
            })
        }),
        http.get(`${base}${CHART_PATH}`, ({ request }) => {
            const refused = rejectUnauthenticated(request)
            if (refused) return refused
            if (typeof charts === 'number') return failWith(charts)
            const id = new URL(request.url).searchParams.get('id') ?? ''
            const points = charts[id.toLowerCase()]
            return points
                ? HttpResponse.json(points)
                : HttpResponse.json(
                      {
                          error: 'No price chart for this asset',
                          code: 'chart_not_found',
                      },
                      { status: 404 },
                  )
        }),
        http.post(`${base}${NFTS_PATH}`, async ({ request }) => {
            const refused = rejectUnauthenticated(request)
            if (refused) return refused
            if (typeof nfts === 'number') return failNftWith(nfts)
            const { ids } = (await request.json()) as { ids: string[] }
            return HttpResponse.json({
                results: ids.map(id => {
                    const caip19 = id.toLowerCase()
                    // The metadata route isn't per account, so it never carries a balance.
                    return {
                        ...(nfts[caip19] ?? unknownNftItem(caip19)),
                        asset_id: caip19,
                        balance: null,
                    }
                }),
            })
        }),
    ]
}
