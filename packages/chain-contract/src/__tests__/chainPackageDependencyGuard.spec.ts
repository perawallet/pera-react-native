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

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

// The lint rules see imports; this sees manifests, which is where a chain
// package or SDK would otherwise slip into a generic package's install graph.
// devDependencies are exempt: tests may build a real chain.

type WorkspaceManifest = {
    dir: string
    name: string
    dependencies?: Record<string, string>
    devDependencies?: Record<string, string>
    peerDependencies?: Record<string, string>
    optionalDependencies?: Record<string, string>
    main?: string
    types?: string
    exports?: unknown
}

const RUNTIME_FIELDS = [
    'dependencies',
    'peerDependencies',
    'optionalDependencies',
] as const

const { CHAIN_PACKAGES } = createRequire(import.meta.url)(
    '../../../../tools/dev/chain-packages.cjs',
) as { CHAIN_PACKAGES: { package: string; sdks: string[] }[] }

// Each chain SDK and the one package that may list it at runtime.
const CHAIN_SDK_OWNERS: ReadonlyMap<string, string> = new Map(
    CHAIN_PACKAGES.flatMap(chainPackage =>
        chainPackage.sdks.map(sdk => [sdk, chainPackage.package] as const),
    ),
)

// A chain package that only declares types has no SDK to own. It may list
// these and nothing else, so its first library has to be given an owner above.
const TYPES_ONLY_CHAIN_PACKAGES: ReadonlySet<string> = new Set([
    '@perawallet/wallet-core-chain-solana',
])
const TYPES_ONLY_DEPENDENCIES: ReadonlySet<string> = new Set([
    '@perawallet/wallet-core-chain-contract',
    'decimal.js',
])

// Exists for specs, which reach its source through a vitest alias. A manifest
// entry or an entry point would let app code import it.
const TEST_ONLY_CHAIN_PACKAGES: ReadonlySet<string> = new Set([
    '@perawallet/wallet-core-chain-fixture',
])
const DEPENDENCY_FIELDS = [...RUNTIME_FIELDS, 'devDependencies'] as const
const ENTRY_POINT_FIELDS = ['main', 'types', 'exports'] as const

const CONFORMANCE_DIR_PREFIX = 'conformance'

const COMPOSITION_ROOT_DIRS = ['apps/', CONFORMANCE_DIR_PREFIX]

const CHAIN_AGNOSTIC_PACKAGES = new Set([
    '@perawallet/wallet-core-chain-contract',
    '@perawallet/wallet-core-chain-shared',
])

const REPO_ROOT = new URL('../../../../', import.meta.url)

const isChainPackage = (name: string): boolean =>
    name.startsWith('@perawallet/wallet-core-chain-') &&
    !CHAIN_AGNOSTIC_PACKAGES.has(name)

const workspaceEntries = (): string[] => {
    const lines = readFileSync(
        new URL('pnpm-workspace.yaml', REPO_ROOT),
        'utf8',
    ).split('\n')
    const start = lines.findIndex(line => line.trim() === 'packages:')
    const entries: string[] = []
    for (const line of lines.slice(start + 1)) {
        if (/^\S/.test(line)) break
        const entry = /^\s+-\s+(\S+)$/.exec(line)?.[1]
        if (entry !== undefined) entries.push(entry)
    }
    return entries
}

// A deleted package leaves untracked dist/ and node_modules/ behind in a local
// checkout, so only directories holding a package.json count.
const workspaceDirs = (entry: string): string[] =>
    (entry.endsWith('/*')
        ? readdirSync(new URL(entry.slice(0, -1), REPO_ROOT), {
              withFileTypes: true,
          })
              .filter(child => child.isDirectory())
              .map(child => `${entry.slice(0, -1)}${child.name}`)
        : [entry]
    ).filter(dir => existsSync(new URL(`${dir}/package.json`, REPO_ROOT)))

const readWorkspaceManifests = (): WorkspaceManifest[] =>
    workspaceEntries()
        .flatMap(workspaceDirs)
        .map(dir => ({
            ...JSON.parse(
                readFileSync(new URL(`${dir}/package.json`, REPO_ROOT), 'utf8'),
            ),
            dir,
        }))

const runtimeDependencies = (manifest: WorkspaceManifest): string[] =>
    RUNTIME_FIELDS.flatMap(field => Object.keys(manifest[field] ?? {}))

const findChainPackageDependencies = (
    manifests: WorkspaceManifest[],
): string[] =>
    manifests
        .filter(
            manifest =>
                !COMPOSITION_ROOT_DIRS.some(root =>
                    manifest.dir.startsWith(root),
                ),
        )
        .flatMap(manifest =>
            runtimeDependencies(manifest)
                .filter(name => isChainPackage(name) && name !== manifest.name)
                .map(name => `${manifest.dir}: ${name}`),
        )

const findChainSdkDependencies = (manifests: WorkspaceManifest[]): string[] =>
    manifests
        // The conformance harnesses drive the SDKs directly and never ship.
        .filter(manifest => !manifest.dir.startsWith(CONFORMANCE_DIR_PREFIX))
        .flatMap(manifest =>
            runtimeDependencies(manifest)
                .filter(name => {
                    const owner = CHAIN_SDK_OWNERS.get(name)
                    return owner !== undefined && owner !== manifest.name
                })
                .map(name => `${manifest.dir}: ${name}`),
        )

const findTypesOnlyDependencies = (manifests: WorkspaceManifest[]): string[] =>
    manifests
        .filter(manifest => TYPES_ONLY_CHAIN_PACKAGES.has(manifest.name))
        .flatMap(manifest =>
            runtimeDependencies(manifest)
                .filter(name => !TYPES_ONLY_DEPENDENCIES.has(name))
                .map(name => `${manifest.dir}: ${name}`),
        )

// No composition root is exempt: listing one there is what would ship it.
const findTypesOnlyConsumers = (manifests: WorkspaceManifest[]): string[] =>
    manifests.flatMap(manifest =>
        runtimeDependencies(manifest)
            .filter(name => TYPES_ONLY_CHAIN_PACKAGES.has(name))
            .map(name => `${manifest.dir}: ${name}`),
    )

const findTestOnlyConsumers = (manifests: WorkspaceManifest[]): string[] =>
    manifests.flatMap(manifest =>
        DEPENDENCY_FIELDS.flatMap(field =>
            Object.keys(manifest[field] ?? {})
                .filter(name => TEST_ONLY_CHAIN_PACKAGES.has(name))
                .map(name => `${manifest.dir}: ${field} ${name}`),
        ),
    )

const findTestOnlyEntryPoints = (manifests: WorkspaceManifest[]): string[] =>
    manifests
        .filter(manifest => TEST_ONLY_CHAIN_PACKAGES.has(manifest.name))
        .flatMap(manifest =>
            ENTRY_POINT_FIELDS.filter(
                field => manifest[field] !== undefined,
            ).map(field => `${manifest.dir}: ${field}`),
        )

const manifestAt = (
    manifests: WorkspaceManifest[],
    dir: string,
): WorkspaceManifest => {
    const manifest = manifests.find(m => m.dir === dir)
    if (manifest === undefined) throw new Error(`no manifest at ${dir}`)
    return structuredClone(manifest)
}

describe('workspace chain-package dependency guard', () => {
    const manifests = readWorkspaceManifests()

    it('finds every workspace manifest and none for a removed package', () => {
        const dirs = manifests.map(m => m.dir)

        expect(dirs).toEqual(
            expect.arrayContaining([
                'packages/accounts',
                'packages/chain-algorand',
                'apps/mobile',
                'conformance',
            ]),
        )
        expect(dirs).not.toContain('packages/asa-inbox')
        expect(dirs).not.toContain('packages/fee-delegation')
    })

    it('resolves every workspace entry to at least one manifest', () => {
        const empty = workspaceEntries().filter(
            entry => workspaceDirs(entry).length === 0,
        )

        expect(workspaceEntries().length).toBeGreaterThan(0)
        expect(empty).toEqual([])
    })

    it('lists no chain package at runtime outside the composition roots, nor one chain inside another', () => {
        expect(findChainPackageDependencies(manifests)).toEqual([])
    })

    it('lists each chain SDK at runtime only in the package that owns it', () => {
        expect(findChainSdkDependencies(manifests)).toEqual([])
    })

    it('reports a copy of the accounts manifest that depends on chain-algorand', () => {
        const accounts = manifestAt(manifests, 'packages/accounts')
        accounts.dependencies = {
            ...accounts.dependencies,
            '@perawallet/wallet-core-chain-algorand': 'workspace:*',
        }

        expect(findChainPackageDependencies([accounts])).toEqual([
            'packages/accounts: @perawallet/wallet-core-chain-algorand',
        ])
    })

    it('reports a chain package that peers on another chain package', () => {
        const ethereum = manifestAt(manifests, 'packages/chain-ethereum')
        ethereum.peerDependencies = {
            ...ethereum.peerDependencies,
            '@perawallet/wallet-core-chain-algorand': 'workspace:*',
        }

        expect(findChainPackageDependencies([ethereum])).toEqual([
            'packages/chain-ethereum: @perawallet/wallet-core-chain-algorand',
        ])
    })

    it('reports the SDK in a generic package', () => {
        const accounts = manifestAt(manifests, 'packages/accounts')
        accounts.dependencies = {
            ...accounts.dependencies,
            algosdk: 'catalog:',
        }

        expect(findChainSdkDependencies([accounts])).toEqual([
            'packages/accounts: algosdk',
        ])
    })

    it('reports viem in a generic package', () => {
        const accounts = manifestAt(manifests, 'packages/accounts')
        accounts.dependencies = { ...accounts.dependencies, viem: 'catalog:' }

        expect(findChainSdkDependencies([accounts])).toEqual([
            'packages/accounts: viem',
        ])
    })

    it("reports one chain's SDK in another chain's package", () => {
        const algorand = manifestAt(manifests, 'packages/chain-algorand')
        algorand.dependencies = { ...algorand.dependencies, viem: 'catalog:' }

        expect(findChainSdkDependencies([algorand])).toEqual([
            'packages/chain-algorand: viem',
        ])
    })

    it('allows an SDK in a conformance harness but not at runtime in an app', () => {
        const harness: WorkspaceManifest = {
            dir: 'conformance-demo',
            name: 'conformance-demo',
            dependencies: { viem: 'catalog:' },
        }
        const app: WorkspaceManifest = {
            dir: 'apps/wallet',
            name: 'wallet',
            dependencies: { algosdk: 'catalog:' },
        }

        expect(findChainSdkDependencies([harness, app])).toEqual([
            'apps/wallet: algosdk',
        ])
    })

    // A chain missing from the map would have its SDK allowed everywhere.
    it('knows an SDK for every chain package, listed by its owner', () => {
        const unowned = manifests
            .filter(manifest => isChainPackage(manifest.name))
            .map(manifest => manifest.name)
            .filter(name => !TYPES_ONLY_CHAIN_PACKAGES.has(name))
            .filter(name => !TEST_ONLY_CHAIN_PACKAGES.has(name))
            .filter(name => ![...CHAIN_SDK_OWNERS.values()].includes(name))
        const unlisted = [...CHAIN_SDK_OWNERS].filter(
            ([sdk, owner]) =>
                !manifests.some(
                    manifest =>
                        manifest.name === owner &&
                        runtimeDependencies(manifest).includes(sdk),
                ),
        )

        expect(unowned).toEqual([])
        expect(unlisted).toEqual([])
    })

    it('lists no library in a types-only chain package', () => {
        const solana = manifestAt(manifests, 'packages/chain-solana')

        expect(findTypesOnlyDependencies(manifests)).toEqual([])

        solana.dependencies = { ...solana.dependencies, zod: 'catalog:' }
        expect(findTypesOnlyDependencies([solana])).toEqual([
            'packages/chain-solana: zod',
        ])
    })

    it('lists no types-only chain package at runtime, composition roots included', () => {
        const app = manifestAt(manifests, 'apps/mobile')

        expect(findTypesOnlyConsumers(manifests)).toEqual([])

        app.dependencies = {
            ...app.dependencies,
            '@perawallet/wallet-core-chain-solana': 'workspace:*',
        }
        expect(findTypesOnlyConsumers([app])).toEqual([
            'apps/mobile: @perawallet/wallet-core-chain-solana',
        ])
    })

    it('lists no test-only chain package in any dependency field, apps included', () => {
        expect(findTestOnlyConsumers(manifests)).toEqual([])
    })

    it.each(DEPENDENCY_FIELDS)(
        'reports a test-only chain package in %s',
        field => {
            const app = manifestAt(manifests, 'apps/mobile')
            app[field] = {
                ...app[field],
                '@perawallet/wallet-core-chain-fixture': 'workspace:*',
            }

            expect(findTestOnlyConsumers([app])).toEqual([
                `apps/mobile: ${field} @perawallet/wallet-core-chain-fixture`,
            ])
        },
    )

    it('gives a test-only chain package no entry point', () => {
        const fixture = manifestAt(manifests, 'packages/chain-fixture')

        expect(findTestOnlyEntryPoints(manifests)).toEqual([])

        fixture.main = 'dist/index.js'
        fixture.types = 'dist/index.d.ts'
        fixture.exports = { '.': './dist/index.js' }
        expect(findTestOnlyEntryPoints([fixture])).toEqual([
            'packages/chain-fixture: main',
            'packages/chain-fixture: types',
            'packages/chain-fixture: exports',
        ])
    })

    it('allows a chain package as a devDependency and in a composition root', () => {
        const generic: WorkspaceManifest = {
            dir: 'packages/generic',
            name: '@perawallet/wallet-core-generic',
            devDependencies: {
                '@perawallet/wallet-core-chain-ethereum': 'workspace:*',
            },
        }
        const app: WorkspaceManifest = {
            dir: 'apps/wallet',
            name: 'wallet',
            dependencies: {
                '@perawallet/wallet-core-chain-algorand': 'workspace:*',
            },
        }

        expect(findChainPackageDependencies([generic, app])).toEqual([])
    })
})
