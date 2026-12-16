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

// One boot of the upgrade replay. It resolves modules as the unit and
// integration projects do, except that the native leaves that persist data are
// the replay's stand-ins, the keystore and platform services are the real ones,
// and every package that owns migration code comes from source so the await
// probe can see it.

import path from 'path'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import svgr from 'vite-plugin-svgr'
import { vmGlobalsSetup } from '@perawallet/wallet-core-devtools/vitest/pool'
import {
    distResolvedPackages,
    distResolvedRoots,
    monorepoRoot,
    mobileRoot,
    rneuiImageRequires,
    sharedRedirections,
    singletons,
} from './vitest.shared'
import { tsconfigPathAliases, workspaceSourceAliases } from './vitest.aliases'
import { awaitProbePlugin } from './src/__upgrade__/faults/awaitProbePlugin'
import { knownBugPlugin } from './src/__upgrade__/faults/knownBugs'
import {
    loadMigrationScope,
    migrationPackageNames,
} from './src/__upgrade__/faults/migrationScope'

const standIn = (file: string): string =>
    path.resolve(mobileRoot, 'src/__upgrade__/standIns', file)

type StandInAlias = { find: string | RegExp; replacement: string }

const standIns: StandInAlias[] = [
    { find: /^react-native-mmkv$/, replacement: standIn('mmkv.ts') },
    { find: /^react-native-keychain$/, replacement: standIn('keychain.ts') },
    {
        find: /^react-native-quick-crypto$/,
        replacement: standIn('quickCrypto.ts'),
    },
    { find: /^expo-sqlite$/, replacement: standIn('expoSqlite.ts') },
    {
        find: '@perawallet/wallet-extension-platform-driver',
        replacement: standIn('platformDriver.ts'),
    },
]

const scope = loadMigrationScope(monorepoRoot)
const fromSource = migrationPackageNames(scope, monorepoRoot)
const distPackages = new Set(
    [...distResolvedPackages].filter(name => !fromSource.has(name)),
)

export default defineConfig({
    root: mobileRoot,
    plugins: [
        awaitProbePlugin({ repoRoot: monorepoRoot, scope }),
        knownBugPlugin(monorepoRoot),
        svgr({
            include: '**/*.svg',
            svgrOptions: {
                expandProps: 'start',
                svgProps: {
                    'data-testid': '{props.testID}',
                    style: '{[props.style].flat(Infinity).reduce((merged, entry) => Object.assign(merged, entry), {})}',
                },
            },
        }),
        react(),
        rneuiImageRequires,
    ],
    assetsInclude: ['**/*.svg'],
    resolve: {
        alias: [
            ...standIns,
            ...sharedRedirections,
            ...singletons,
            ...tsconfigPathAliases(path.resolve(mobileRoot, 'tsconfig.json')),
            { find: '@', replacement: path.resolve(mobileRoot, 'src') },
            ...workspaceSourceAliases({
                packageRoots: [
                    path.join(monorepoRoot, 'packages'),
                    path.join(monorepoRoot, 'extensions'),
                ],
                skipPackages: new Set([
                    ...distPackages,
                    '@perawallet/wallet-extension-platform-driver',
                    ...sharedRedirections.map(({ find }) => String(find)),
                ]),
                skipSpecifiers: distResolvedRoots,
            }),
        ],
        extensions: [
            '.mjs',
            '.js',
            '.mts',
            '.ts',
            '.jsx',
            '.tsx',
            '.json',
            '.d.ts',
        ],
        preserveSymlinks: false,
    },
    optimizeDeps: { esbuildOptions: { loader: { '.js': 'jsx' } } },
    test: {
        globals: true,
        environment: 'jsdom',
        include: ['src/__upgrade__/boot.run.ts'],
        setupFiles: [
            vmGlobalsSetup,
            path.resolve(mobileRoot, 'vitest.realm-setup.ts'),
            // First, so its module mocks are registered before anything loads the kit.
            path.resolve(mobileRoot, 'src/__upgrade__/faults/probe.setup.ts'),
            path.resolve(mobileRoot, 'src/__upgrade__/upgrade.setup.ts'),
        ],
        pool: 'forks',
        maxWorkers: 1,
        testTimeout: 300_000,
        hookTimeout: 120_000,
        server: { deps: { inline: [/@algorandfoundation\//] } },
    },
})
