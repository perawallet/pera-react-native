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

// @vitest-environment jsdom
import { renderHook } from '@testing-library/react'
import {
    afterAll,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest'
import { fixtureCapabilityDefaults } from '@perawallet/wallet-core-chain-fixture/capability-defaults'
import { FIXTURE_CHAIN_ID } from '@perawallet/wallet-core-chain-fixture/chain'
import { fixtureDescriptor } from '@perawallet/wallet-core-chain-fixture/descriptor'
import {
    fixtureCustomNodeAdapter,
    fixtureEndpoints,
    fixtureNodeEndpointAdapter,
    setFixtureEndpointOverrides,
} from '@perawallet/wallet-core-chain-fixture/node'
import { FIXTURE_NODE_URL } from '@perawallet/wallet-core-chain-fixture/node-client'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { customNodeAdapters } from '../custom-node'
import { useCustomNode } from '../hooks/useCustomNode'
import { nodeEndpointAdapters, withEndpointOverrides } from '../node-endpoint'

const OVERRIDE = 'https://my-node.test'

describe('node selection for a chain of another family', () => {
    beforeAll(() =>
        vi.stubGlobal('fetch', async () =>
            Response.json({
                genesisId: 'fixturehex-test',
                genesisHash: 'hash',
            }),
        ),
    )
    afterAll(() => vi.unstubAllGlobals())
    beforeEach(() => {
        getProvider().chains.register(
            fixtureDescriptor,
            fixtureCapabilityDefaults,
        )
        customNodeAdapters.reset()
        nodeEndpointAdapters.reset()
        customNodeAdapters.register(fixtureCustomNodeAdapter)
        nodeEndpointAdapters.register(fixtureNodeEndpointAdapter)
        setFixtureEndpointOverrides(undefined)
    })

    it("offers the chain's custom node adapter", () => {
        const { result } = renderHook(() => useCustomNode(FIXTURE_CHAIN_ID))

        expect(result.current).toBe(fixtureCustomNodeAdapter)
    })

    it('sends requests to the override on the network it names only', () => {
        const adapter = nodeEndpointAdapters.get(FIXTURE_CHAIN_ID)

        setFixtureEndpointOverrides({ testnet: OVERRIDE })

        expect(adapter.endpointUrl('testnet')).toBe(OVERRIDE)
        expect(adapter.endpointUrl('mainnet')).toBe(FIXTURE_NODE_URL)
        expect(
            withEndpointOverrides(fixtureEndpoints, { devnet: OVERRIDE }),
        ).toEqual(fixtureEndpoints)
    })

    it("checks an override against the network's own genesis", async () => {
        const adapter = nodeEndpointAdapters.get(FIXTURE_CHAIN_ID)

        await expect(
            adapter.checkOverride?.('testnet', OVERRIDE),
        ).resolves.toBe('matches')
        await expect(
            adapter.checkOverride?.('mainnet', OVERRIDE),
        ).resolves.toBe('wrong-network')
    })
})
