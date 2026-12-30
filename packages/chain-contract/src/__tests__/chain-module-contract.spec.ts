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
import { CHAIN_ADAPTER_NAMES, type ChainAdapterName } from '../adapter-names'
import type { ChainCapabilities, ChainCapability } from '../models/capabilities'
import { CHAIN_CAPABILITIES } from '../models/capabilities'
import type { ChainDescriptor } from '../models/descriptor'
import type { ChainFamily, ChainId } from '../models/identity'
import type { ChainContext, ChainModule } from '../models/module'
import {
    createChainAdapterRegistry,
    type ChainAdapterRegistry,
} from '../registry'
import {
    chainModuleContractTests,
    chainModuleContractViolations,
    type ChainModuleContractFixtures,
} from './chain-module-contract'
import { FIXTURE_CHAIN_ID } from './fixture-chain'
import { TEST_SIGNING_SCHEMES } from './signing-schemes'
import { testHdPath } from './hd-paths'

type TestAdapter = { chainId: ChainId }

const registries = Object.fromEntries(
    CHAIN_ADAPTER_NAMES.map(name => [
        name,
        createChainAdapterRegistry<TestAdapter>(name),
    ]),
) as Record<ChainAdapterName, ChainAdapterRegistry<TestAdapter>>

const adapters = Object.fromEntries(
    CHAIN_ADAPTER_NAMES.map(name => [name, { chainId: FIXTURE_CHAIN_ID }]),
) as Record<ChainAdapterName, TestAdapter>

const descriptor: ChainDescriptor = {
    id: FIXTURE_CHAIN_ID,
    family: 'fixture' as ChainFamily,
    displayName: 'Fixture',
    networks: [],
    nativeAsset: {
        ref: { chainId: FIXTURE_CHAIN_ID, assetId: 'native' },
        symbol: 'FXH',
        name: 'Fixture',
        decimals: 6,
    },
    signing: {
        schemes: [TEST_SIGNING_SCHEMES.ed25519],
        hdPaths: [],
        rawKeySchemes: [],
    },
    protocol: {
        canChooseFeePreset: false,
        signsMaxFee: false,
        hasAccountNonce: false,
        supportsReplacement: false,
        supportsNativeMultisig: false,
        supportsRekey: false,
        hasTokenApproval: false,
        requiresAssetOptIn: false,
        confirmsOnSubmit: true,
    },
    explorer: {
        name: 'Fixture Explorer',
        accountUrl: () => undefined,
        transactionUrl: () => undefined,
        assetUrl: () => undefined,
        collectibleUrl: () => undefined,
    },
    finality: { kind: 'instant' },
    uriSchemes: ['fixturehex'],
    enabledByDefault: true,
}

const capabilityDefaults = Object.fromEntries(
    CHAIN_CAPABILITIES.map(capability => [capability, capability === 'send']),
) as ChainCapabilities

const moduleWith = ({
    registered = CHAIN_ADAPTER_NAMES,
    supports = ['send'],
    signing = descriptor.signing,
    register,
}: {
    registered?: readonly ChainAdapterName[]
    supports?: readonly ChainCapability[]
    signing?: ChainDescriptor['signing']
    register?: ChainModule['register']
} = {}): ChainModule => ({
    descriptor: { ...descriptor, signing },
    capabilityDefaults,
    supportedCapabilities: supports,
    register:
        register ??
        (() => {
            for (const name of registered) {
                registries[name].register(adapters[name])
            }
        }),
})

const allBut = (...names: ChainAdapterName[]): readonly ChainAdapterName[] =>
    CHAIN_ADAPTER_NAMES.filter(name => !names.includes(name))

const violationsOf = (
    module: ChainModule,
    without: readonly ChainAdapterName[] = [],
    passed: ChainModuleContractFixtures['registries'] = registries,
): string[] =>
    chainModuleContractViolations(module, {
        registries: passed,
        without,
        makeContext: () => ({}) as ChainContext,
    })

describe('chainModuleContractViolations', () => {
    it('reports nothing for a module that registers every adapter', () => {
        expect(violationsOf(moduleWith())).toEqual([])
    })

    it('reports an adapter that is neither registered nor listed in without', () => {
        const module = moduleWith({ registered: allBut('swap') })

        expect(violationsOf(module)).toEqual([
            expect.stringContaining('no "swap" adapter'),
        ])
        expect(violationsOf(module, ['swap'])).toEqual([])
    })

    it('reports a name in without that the chain registers anyway', () => {
        expect(violationsOf(moduleWith(), ['swap'])).toEqual([
            expect.stringContaining('"swap" adapter but lists it in without'),
        ])
    })

    it.each([
        'addressCodec',
        'accounts',
        'account-presentation',
        'assets',
    ] as const)('does not let a chain go without "%s"', name => {
        const module = moduleWith({ registered: allBut(name) })

        expect(violationsOf(module, [name])).toEqual([
            expect.stringContaining(`cannot go without "${name}"`),
        ])
    })

    it.each([
        ['hdPaths', { hdPaths: [testHdPath()] }],
        ['rawKeySchemes', { rawKeySchemes: [TEST_SIGNING_SCHEMES.ed25519] }],
    ])(
        'does not let a chain with %s go without "keyDerivation"',
        (_, entries) => {
            const module = moduleWith({
                registered: allBut('keyDerivation'),
                signing: { ...descriptor.signing, ...entries },
            })

            expect(violationsOf(module, ['keyDerivation'])).toEqual([
                expect.stringContaining('cannot go without "keyDerivation"'),
            ])
        },
    )

    it('lets a chain with no keys to derive or import go without "keyDerivation"', () => {
        const module = moduleWith({ registered: allBut('keyDerivation') })

        expect(violationsOf(module, ['keyDerivation'])).toEqual([])
    })

    it('reports a chain that sends with no reviewer of either kind', () => {
        const module = moduleWith({
            registered: allBut('reviewer', 'transactionReviewer'),
        })

        expect(
            violationsOf(module, ['reviewer', 'transactionReviewer']),
        ).toEqual([expect.stringContaining('no reviewer')])
    })

    it.each(['reviewer', 'transactionReviewer'] as const)(
        'takes "%s" alone as the reviewer of a chain that sends',
        name => {
            const other =
                name === 'reviewer' ? 'transactionReviewer' : 'reviewer'
            const module = moduleWith({ registered: allBut(other) })

            expect(violationsOf(module, [other])).toEqual([])
        },
    )

    it('reports an adapter under another chain id as missing and as a stray', () => {
        const stray = { chainId: 'solana' as ChainId }
        const module = moduleWith({
            register: () => {
                for (const name of allBut('swap')) {
                    registries[name].register(adapters[name])
                }
                registries.swap.register(stray)
            },
        })

        expect(violationsOf(module)).toEqual([
            expect.stringContaining('no "swap" adapter'),
            expect.stringContaining('"swap" registry holds "solana"'),
        ])
    })

    it('reports a module that throws when the app bootstraps twice', () => {
        const module = moduleWith({
            register: () => {
                for (const name of CHAIN_ADAPTER_NAMES) {
                    registries[name].register({ chainId: FIXTURE_CHAIN_ID })
                }
            },
        })

        expect(violationsOf(module)).toEqual([
            expect.stringContaining('registering it a second time throws'),
        ])
    })

    it('reports a supported capability with a missing adapter, on by default or not', () => {
        const module = moduleWith({
            registered: allBut('swap'),
            supports: ['send', 'swap'],
        })

        expect(violationsOf(module, ['swap'])).toEqual([
            expect.stringContaining('supports "swap" but the "swap" registry'),
        ])
    })

    it('counts a registry that was not passed as holding no adapter', () => {
        const { swap: _swap, ...passed } = registries
        const module = moduleWith({ supports: ['send', 'swap'] })
        registries.swap.reset()

        expect(violationsOf(module, ['swap'], passed)).toEqual([
            expect.stringContaining('supports "swap" but the "swap" registry'),
        ])
    })
})

chainModuleContractTests(moduleWith(), {
    registries,
    without: [],
    makeContext: () => ({}) as ChainContext,
})
