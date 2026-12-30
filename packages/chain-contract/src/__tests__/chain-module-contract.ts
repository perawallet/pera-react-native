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

import { beforeAll, describe, expect, it } from 'vitest'
import { CHAIN_ADAPTER_NAMES, type ChainAdapterName } from '../adapter-names'
import type { CapabilityAdapterName } from '../capabilities/adapters'
import {
    createChainRegistry,
    registerChainSetup,
    type ChainRegistry,
} from '../chain-registry'
import type { ChainId } from '../models/identity'
import type { ChainContext, ChainModule } from '../models/module'
import {
    capabilityAdapterContractTests,
    capabilityAdapterContractViolations,
    type CapabilityAdapterRegistries,
} from './capability-adapter-contract'

/** Structural, so the Ledger driver registry, which has no `list`, fits too. */
export interface ChainAdapterRegistryHandle {
    has(chainId: ChainId): boolean
    reset(): void
    list?(): readonly { chainId: string }[]
}

export type ChainAdapterRegistries = Readonly<
    Partial<Record<ChainAdapterName, ChainAdapterRegistryHandle>>
>

export interface ChainModuleContractFixtures {
    registries: ChainAdapterRegistries
    /**
     * The adapters the chain deliberately doesn't have. `registries` still
     * takes theirs when the chain package depends on the owning package, so
     * an adapter registered anyway is caught.
     */
    without: readonly ChainAdapterName[]
    makeContext(): ChainContext
}

// Shared code reads these for every chain, whatever it supports.
const ALWAYS_REQUIRED: readonly ChainAdapterName[] = [
    'addressCodec',
    'accounts',
    'account-presentation',
    'assets',
]

const hasAdapter = (
    { registries }: ChainModuleContractFixtures,
    name: ChainAdapterName,
    chainId: ChainId,
): boolean => registries[name]?.has(chainId) ?? false

const parityRegistries = ({
    registries,
}: ChainModuleContractFixtures): CapabilityAdapterRegistries =>
    Object.fromEntries(
        CHAIN_ADAPTER_NAMES.map(name => [
            name,
            registries[name] ?? { has: () => false },
        ]),
    ) as Record<CapabilityAdapterName, ChainAdapterRegistryHandle>

const register = (
    module: ChainModule,
    { makeContext }: ChainModuleContractFixtures,
    chains: ChainRegistry,
): void => {
    const chainId = module.descriptor.id
    registerChainSetup(
        [{ chainId, enabled: true, module, endpoints: {} }],
        chains,
        makeContext,
    )
}

const registerClean = (
    module: ChainModule,
    fixtures: ChainModuleContractFixtures,
    chains: ChainRegistry,
): void => {
    for (const registry of Object.values(fixtures.registries)) {
        registry.reset()
    }
    chains.reset()
    register(module, fixtures, chains)
}

const coverageViolations = (
    module: ChainModule,
    fixtures: ChainModuleContractFixtures,
    name: ChainAdapterName,
): string[] => {
    const chainId = module.descriptor.id
    const isExcluded = fixtures.without.includes(name)
    const isRegistered = hasAdapter(fixtures, name, chainId)

    if (!isExcluded && !isRegistered) {
        return [
            `chain "${chainId}" has no "${name}" adapter: register one or list it in without`,
        ]
    }
    if (isExcluded && isRegistered) {
        return [
            `chain "${chainId}" registers a "${name}" adapter but lists it in without`,
        ]
    }
    return []
}

const requiredViolations = (
    { descriptor }: ChainModule,
    { without }: ChainModuleContractFixtures,
): string[] => {
    const { hdPaths, rawKeySchemes } = descriptor.signing
    const required =
        hdPaths.length > 0 || rawKeySchemes.length > 0
            ? [...ALWAYS_REQUIRED, 'keyDerivation' as const]
            : ALWAYS_REQUIRED

    return required
        .filter(name => without.includes(name))
        .map(name => `chain "${descriptor.id}" cannot go without "${name}"`)
}

const reviewerViolations = (
    module: ChainModule,
    fixtures: ChainModuleContractFixtures,
): string[] => {
    const chainId = module.descriptor.id
    const hasReviewer =
        hasAdapter(fixtures, 'reviewer', chainId) ||
        hasAdapter(fixtures, 'transactionReviewer', chainId)

    return module.supportedCapabilities.includes('send') && !hasReviewer
        ? [
              `chain "${chainId}" supports "send" with no reviewer: it needs a "reviewer" or a "transactionReviewer" adapter`,
          ]
        : []
}

const strayViolations = (
    { descriptor }: ChainModule,
    { registries }: ChainModuleContractFixtures,
): string[] =>
    Object.entries(registries).flatMap(([name, registry]) =>
        (registry.list?.() ?? [])
            .filter(adapter => adapter.chainId !== descriptor.id)
            .map(
                adapter =>
                    `the "${name}" registry holds "${adapter.chainId}" after registering only "${descriptor.id}"`,
            ),
    )

const repeatViolations = (
    module: ChainModule,
    fixtures: ChainModuleContractFixtures,
    chains: ChainRegistry,
): string[] => {
    try {
        register(module, fixtures, chains)
        return []
    } catch (error) {
        return [
            `chain "${module.descriptor.id}": registering it a second time throws: ${String(error)}`,
        ]
    }
}

/**
 * Resets the registries, registers `module` the way the app does, and returns
 * a message for each broken rule.
 */
export const chainModuleContractViolations = (
    module: ChainModule,
    fixtures: ChainModuleContractFixtures,
): string[] => {
    const chains = createChainRegistry()
    registerClean(module, fixtures, chains)

    return [
        ...CHAIN_ADAPTER_NAMES.flatMap(name =>
            coverageViolations(module, fixtures, name),
        ),
        ...requiredViolations(module, fixtures),
        ...reviewerViolations(module, fixtures),
        ...strayViolations(module, fixtures),
        ...capabilityAdapterContractViolations(
            chains,
            parityRegistries(fixtures),
        ),
        // Last: a second registration may leave the registries half changed.
        ...repeatViolations(module, fixtures, chains),
    ]
}

/**
 * Every chain package runs this over its own module. With an empty `without`,
 * a new chain starts with one failing test per registry it hasn't filled.
 */
export const chainModuleContractTests = (
    module: ChainModule,
    fixtures: ChainModuleContractFixtures,
): void => {
    describe(`ChainModule contract: ${module.descriptor.id}`, () => {
        const chains = createChainRegistry()

        beforeAll(() => {
            registerClean(module, fixtures, chains)
        })

        it.each(CHAIN_ADAPTER_NAMES)(
            'registers a "%s" adapter or lists it in without',
            name => {
                expect(coverageViolations(module, fixtures, name)).toEqual([])
            },
        )

        it('goes without no adapter shared code needs from every chain', () => {
            expect(requiredViolations(module, fixtures)).toEqual([])
        })

        it('has a reviewer if it supports send', () => {
            expect(reviewerViolations(module, fixtures)).toEqual([])
        })

        it('registers adapters under its own chain id only', () => {
            expect(strayViolations(module, fixtures)).toEqual([])
        })

        capabilityAdapterContractTests(chains, parityRegistries(fixtures))

        // Last: a second registration may leave the registries half changed.
        it('can be registered a second time', () => {
            expect(repeatViolations(module, fixtures, chains)).toEqual([])
        })
    })
}
