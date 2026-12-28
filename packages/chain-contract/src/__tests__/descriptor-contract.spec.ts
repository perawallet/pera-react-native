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
import {
    CHAIN_CAPABILITIES,
    type ChainCapabilities,
} from '../models/capabilities'
import type { ChainDescriptor } from '../models/descriptor'
import type { ChainNetwork } from '../models/identity'
import {
    descriptorContractTests,
    descriptorContractViolations,
} from './descriptor-contract'
import { FOUR_LEVEL_HD_PATH, PURPOSE_HD_PATHS, testHdPath } from './hd-paths'
import { TEST_SIGNING_SCHEMES } from './signing-schemes'

const network = (
    overrides: Partial<ChainNetwork> & Pick<ChainNetwork, 'id'>,
): ChainNetwork => ({
    tier: 'mainnet',
    displayName: overrides.id,
    isDefaultForTier: false,
    caip2: `algorand:${overrides.id}`,
    nativeRef: {
        kind: 'algorand',
        genesisId: overrides.id,
        genesisHash: 'AA==',
    },
    status: 'active',
    ...overrides,
})

const EXPLORER_BASE: Partial<Record<string, string>> = {
    mainnet: 'https://explorer.example',
    testnet: 'https://testnet.explorer.example',
    betanet: 'https://betanet.explorer.example',
}

const explorerUrl = (networkId: string, path: string): string | undefined => {
    const base = EXPLORER_BASE[networkId]
    return base ? `${base}/${path}` : undefined
}

const fixture: ChainDescriptor = {
    id: 'algorand',
    family: 'algorand',
    displayName: 'Algorand',
    networks: [
        network({ id: 'mainnet', tier: 'mainnet', isDefaultForTier: true }),
        network({ id: 'testnet', tier: 'testnet', isDefaultForTier: true }),
        network({ id: 'betanet', tier: 'testnet' }),
        network({ id: 'custom', tier: 'testnet', caip2: undefined }),
    ],
    nativeAsset: {
        ref: { chainId: 'algorand', assetId: '0' },
        symbol: 'ALGO',
        name: 'Algo',
        decimals: 6,
    },
    signing: {
        schemes: [TEST_SIGNING_SCHEMES.ed25519],
        hdPaths: [testHdPath()],
        rawKeySchemes: [],
    },
    protocol: {
        feeModel: 'flat',
        hasAccountNonce: false,
        supportsReplacement: false,
        supportsNativeMultisig: true,
        supportsRekey: true,
        hasTokenApproval: false,
        requiresAssetOptIn: true,
        confirmsOnSubmit: true,
    },
    explorer: {
        name: 'Pera Explorer',
        accountUrl: (networkId, address) =>
            explorerUrl(networkId, `account/${address}`),
        transactionUrl: (networkId, txId) =>
            explorerUrl(networkId, `tx/${txId}`),
        assetUrl: (networkId, assetId) =>
            explorerUrl(networkId, `asset/${assetId}`),
        collectibleUrl: (networkId, assetId) =>
            explorerUrl(networkId, `asset/${assetId}`),
    },
    finality: { kind: 'instant' },
    uriSchemes: ['algorand'],
    enabledByDefault: true,
}

const defaults = Object.fromEntries(
    CHAIN_CAPABILITIES.map(capability => [capability, true]),
) as ChainCapabilities

const withNetworks = (networks: ChainNetwork[]): ChainDescriptor => ({
    ...fixture,
    networks,
})

descriptorContractTests(fixture, defaults)

describe('descriptorContractViolations', () => {
    it('exempts a custom network from the CAIP-2 and explorer rules', () => {
        expect(descriptorContractViolations(fixture, defaults)).toEqual([])
    })

    it('names the tier that has two defaults', () => {
        const descriptor = withNetworks(
            fixture.networks.map(n =>
                n.id === 'betanet'
                    ? { ...n, tier: 'mainnet', isDefaultForTier: true }
                    : n,
            ),
        )

        expect(descriptorContractViolations(descriptor, defaults)).toEqual([
            'tier "mainnet" has 2 default networks; expected exactly 1',
        ])
    })

    it('names the tier that has no default', () => {
        const descriptor = withNetworks(
            fixture.networks.map(n =>
                n.tier === 'testnet' ? { ...n, isDefaultForTier: false } : n,
            ),
        )

        expect(descriptorContractViolations(descriptor, defaults)).toEqual([
            'tier "testnet" has 0 default networks; expected exactly 1',
        ])
    })

    it('names a tier the chain does not declare', () => {
        const descriptor = withNetworks(
            fixture.networks.filter(n => n.tier === 'mainnet'),
        )

        expect(descriptorContractViolations(descriptor, defaults)).toEqual([
            'tier "testnet" has 0 default networks; expected exactly 1',
        ])
    })

    it('names a non-custom network without a CAIP-2 id', () => {
        const descriptor = withNetworks(
            fixture.networks.map(n =>
                n.id === 'betanet' ? { ...n, caip2: undefined } : n,
            ),
        )

        expect(descriptorContractViolations(descriptor, defaults)).toEqual([
            'network "betanet" has no CAIP-2 id',
        ])
    })

    it('names the explorer builder and network that return no URL', () => {
        const descriptor: ChainDescriptor = {
            ...fixture,
            explorer: {
                ...fixture.explorer,
                assetUrl: (networkId, assetId) =>
                    networkId === 'betanet'
                        ? undefined
                        : fixture.explorer.assetUrl(networkId, assetId),
            },
        }

        expect(descriptorContractViolations(descriptor, defaults)).toEqual([
            'explorer.assetUrl returned no URL for network "betanet"',
        ])
    })

    it('rejects an explorer URL that does not parse', () => {
        const descriptor: ChainDescriptor = {
            ...fixture,
            explorer: { ...fixture.explorer, accountUrl: () => 'not a url' },
        }

        expect(descriptorContractViolations(descriptor, defaults)).toEqual([
            'explorer.accountUrl returned no URL for network "mainnet"',
            'explorer.accountUrl returned no URL for network "testnet"',
            'explorer.accountUrl returned no URL for network "betanet"',
        ])
    })

    it('names a descriptor with no URI scheme', () => {
        const descriptor: ChainDescriptor = { ...fixture, uriSchemes: [] }

        expect(descriptorContractViolations(descriptor, defaults)).toEqual([
            'uriSchemes is empty',
        ])
    })

    it('names a URI scheme written with its colon', () => {
        const descriptor: ChainDescriptor = {
            ...fixture,
            uriSchemes: ['fixture:'],
        }

        expect(descriptorContractViolations(descriptor, defaults)).toEqual([
            'uri scheme "fixture:" is not a bare lower-case scheme',
        ])
    })

    it('names a capability missing from capabilityDefaults', () => {
        const { swap: _swap, ...rest } = defaults

        expect(
            descriptorContractViolations(fixture, rest as ChainCapabilities),
        ).toEqual(['capabilityDefaults is missing "swap"'])
    })

    it('treats a non-boolean default as missing', () => {
        const partial = {
            ...defaults,
            card: 'true',
        } as unknown as ChainCapabilities

        expect(descriptorContractViolations(fixture, partial)).toEqual([
            'capabilityDefaults is missing "card"',
        ])
    })

    const withHdPaths = (
        hdPaths: ChainDescriptor['signing']['hdPaths'],
        schemes = hdPaths.map(path => path.scheme),
    ): ChainDescriptor => ({
        ...fixture,
        signing: { ...fixture.signing, schemes, hdPaths },
    })

    it.each([
        ['no path', []],
        ['a four-level path', [FOUR_LEVEL_HD_PATH]],
        ['several paths of one coin', PURPOSE_HD_PATHS],
    ])('accepts %s', (_label, hdPaths) => {
        expect(
            descriptorContractViolations(withHdPaths(hdPaths), defaults),
        ).toEqual([])
    })

    it('names a path whose scheme the chain does not sign with', () => {
        const descriptor = withHdPaths(
            [testHdPath({ scheme: TEST_SIGNING_SCHEMES.secp256k1 })],
            [TEST_SIGNING_SCHEMES.ed25519],
        )

        expect(descriptorContractViolations(descriptor, defaults)).toEqual([
            'hdPaths[0] signs with a scheme missing from schemes',
        ])
    })

    it('names a path whose scheme is never derived', () => {
        const descriptor = withHdPaths([
            testHdPath({ scheme: TEST_SIGNING_SCHEMES.postQuantum }),
        ])

        expect(descriptorContractViolations(descriptor, defaults)).toEqual([
            'hdPaths[0] signs with a scheme that has no derivation',
        ])
    })

    it('names a non-hardened segment on a hardened-only derivation', () => {
        const descriptor = withHdPaths([
            testHdPath({ scheme: FOUR_LEVEL_HD_PATH.scheme }),
        ])

        expect(descriptorContractViolations(descriptor, defaults)).toEqual([
            'hdPaths[0] derives with slip10, which needs every segment hardened',
        ])
    })

    it('names an index two segments of one path walk', () => {
        const template = testHdPath()
        const descriptor = withHdPaths([
            {
                ...template,
                segments: [...template.segments, template.segments[0]!],
            },
        ])

        expect(descriptorContractViolations(descriptor, defaults)).toEqual([
            'hdPaths[0] uses the account index twice',
        ])
    })

    it.each([
        ['a gap limit of zero', { gapLimit: 0 }],
        ['a fractional gap limit', { gapLimit: 1.5 }],
        ['an endless index limit', { indexLimit: Infinity }],
        ['an index limit short of the gap limit', { indexLimit: 4 }],
    ])('names %s', (_label, walk) => {
        const descriptor = withHdPaths([testHdPath({}, { keyIndex: walk })])

        expect(descriptorContractViolations(descriptor, defaults)).toEqual([
            'hdPaths[0] walks the keyIndex index with limits that are not positive integers, the index limit at least the gap limit',
        ])
    })
})
