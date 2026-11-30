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
import { toSearchRows } from '../searchRows'

type Input = Parameters<typeof toSearchRows>[0]

const typing = (overrides: Partial<Input>): Input => ({
    filter: 'all',
    isTyping: true,
    isDebouncing: false,
    typedUrl: null,
    isWebSearchRowVisible: false,
    dappResults: [],
    assetResults: [],
    hiddenUnvettedResults: [],
    isLoadingDapps: false,
    isDappSearchUnavailable: false,
    isLoadingAssets: false,
    isLoadingMoreAssets: false,
    isAssetSearchIncomplete: false,
    isAssetSearchUnavailable: false,
    recents: [],
    ...overrides,
})

const kinds = (input: Input) => toSearchRows(input).map(row => row.kind)

describe('toSearchRows', () => {
    it('shows only the typed-url row for a domain nothing matches', () => {
        expect(
            kinds(
                typing({
                    isWebSearchRowVisible: true,
                    typedUrl: 'https://aave.org',
                }),
            ),
        ).toEqual(['typedUrl'])
    })

    it('offers the web search under No results for a word nothing matches', () => {
        expect(kinds(typing({ isWebSearchRowVisible: true }))).toEqual([
            'noResults',
            'webSearch',
        ])
    })

    it('lists the web search after the dApps and assets found in the app', () => {
        const dapp = {
            url: 'https://uniswap.example',
            name: 'Uniswap',
            logo: null,
            categories: [],
            chains: [],
        }
        const asset = {
            scope: { chainId: 'ethereum', networkId: 'mainnet' },
            asset: { assetId: 'uni', name: 'Uniswap' },
        }
        expect(
            kinds(
                typing({
                    isWebSearchRowVisible: true,
                    dappResults: [dapp],
                    assetResults: [asset] as never,
                }),
            ),
        ).toEqual(['dapp', 'asset', 'webSearch'])
    })

    it('keeps the web search last while the results load', () => {
        expect(
            kinds(
                typing({ isWebSearchRowVisible: true, isLoadingAssets: true }),
            ),
        ).toEqual(['loading', 'webSearch'])
    })

    it('shows the loading rows under the results while more of them load', () => {
        const asset = {
            scope: { chainId: 'ethereum', networkId: 'mainnet' },
            asset: { assetId: '0x1', name: 'Aave' },
        } as Input['assetResults'][number]

        expect(
            kinds(
                typing({
                    isWebSearchRowVisible: true,
                    assetResults: [asset],
                    isLoadingMoreAssets: true,
                }),
            ),
        ).toEqual(['asset', 'loading', 'webSearch'])
    })

    it('offers the held-back unverified results under the listed ones, naming the first three', () => {
        const named = (name: string) =>
            ({
                scope: { chainId: 'algorand', networkId: 'mainnet' },
                asset: { assetId: name, name },
            }) as Input['assetResults'][number]

        const rows = toSearchRows(
            typing({
                isWebSearchRowVisible: true,
                assetResults: [named('Uniswap')],
                hiddenUnvettedResults: [
                    named('Uniswap#0'),
                    named('Black Uniswap Reaper'),
                    named('Pedro in Uniswap'),
                    named('uniswap.algo'),
                ],
            }),
        )

        expect(rows.map(row => row.kind)).toEqual([
            'asset',
            'showUnvetted',
            'webSearch',
        ])
        expect(rows[1]).toMatchObject({
            preview: 'Uniswap#0, Black Uniswap Reaper, Pedro in Uniswap',
        })
    })

    it('names a nameless held-back asset by its unit name or id in the preview', () => {
        const asset = (assetId: string, name: string, unitName?: string) =>
            ({
                scope: { chainId: 'algorand', networkId: 'mainnet' },
                asset: { assetId, name, unitName },
            }) as Input['assetResults'][number]

        const rows = toSearchRows(
            typing({
                hiddenUnvettedResults: [
                    asset('1', '', 'UNI0'),
                    asset('2', ''),
                    asset('3', 'Pedro in Uniswap'),
                ],
            }),
        )

        expect(rows.find(row => row.kind === 'showUnvetted')).toMatchObject({
            preview: 'UNI0, 2, Pedro in Uniswap',
        })
    })

    it('shows no No results row while the fold row stands for held-back results', () => {
        const held = {
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            asset: { assetId: '1', name: 'Uniswap#0' },
        } as Input['assetResults'][number]

        expect(kinds(typing({ hiddenUnvettedResults: [held] }))).toEqual([
            'showUnvetted',
        ])
    })

    it('shows No results under the dApps tab, which has no typed-url row', () => {
        expect(kinds(typing({ filter: 'dapps' }))).toEqual(['noResults'])
    })

    // Deliberate for now: the typed-url row is All-only, so the filtered tabs
    // keep No results for a domain nothing lists.
    it.each(['dapps', 'markets'] as const)(
        'shows No results under %s for a domain nothing matches',
        filter => {
            expect(
                kinds(typing({ filter, typedUrl: 'https://aave.org' })),
            ).toEqual(['noResults'])
        },
    )

    it('shows the loading row, not No results, while a search runs', () => {
        expect(
            kinds(
                typing({
                    isWebSearchRowVisible: true,
                    typedUrl: 'https://aave.org',
                    isDebouncing: true,
                }),
            ),
        ).toEqual(['typedUrl', 'loading'])
    })
})
