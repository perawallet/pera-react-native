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

import { defineConfig } from 'vitest/config'
import {
    poolConfig,
    vmGlobalsSetup,
} from '@perawallet/wallet-core-devtools/vitest/pool'
import react from '@vitejs/plugin-react'
import svgr from 'vite-plugin-svgr'
import path from 'path'
import {
    type AliasEntry,
    tsconfigPathAliases,
    workspaceSourceAliases,
} from './vitest.aliases'

const monorepoRoot = path.resolve(__dirname, '../..')
const testUtil = (file: string): string =>
    path.resolve(__dirname, './src/test-utils', file)

const redirections: AliasEntry[] = [
    {
        // The published expo-linear-gradient build ships untransformed
        // JSX that vitest's parser can't read; swap it for a stub.
        find: 'expo-linear-gradient',
        replacement: testUtil('expo-linear-gradient-stub.tsx'),
    },
    {
        // Ships untranspiled sources that vitest can't parse; tests don't need
        // real keyboard tracking, so route through a passthrough stub.
        find: 'react-native-keyboard-controller',
        replacement: testUtil('keyboard-controller-stub.tsx'),
    },
]

// Pinned to this app's own copy so an import from another workspace package
// resolves to the same module instance; under pnpm those packages have no
// react-native-web of their own, and a second React breaks hooks.
const singletons: AliasEntry[] = [
    {
        find: 'react-native',
        replacement: path.resolve(__dirname, './node_modules/react-native-web'),
    },
    {
        find: 'react',
        replacement: path.resolve(__dirname, './node_modules/react'),
    },
    {
        find: 'react-dom',
        replacement: path.resolve(__dirname, './node_modules/react-dom'),
    },
    {
        find: '@tanstack/react-query',
        replacement: path.resolve(
            __dirname,
            './node_modules/@tanstack/react-query',
        ),
    },
]

// @rneui/base loads its rating images with CommonJS `require('./x.png')` inside
// ESM files. Once inlined, node would try to parse the PNG as JavaScript, so
// the calls are rewritten to the asset source object React Native would hand back.
const rneuiImageRequires = {
    name: 'rneui-image-requires',
    transform(code: string, id: string) {
        if (!id.includes('/@rneui/') || !code.includes('.png')) return null
        return code.replace(
            /require\((['"][^'"]+\.png['"])\)/g,
            (_match, source) => `({ uri: ${source} })`,
        )
    },
}

// Need a real Node realm, which the vmThreads pool's per-file context isn't:
// Expo's Metro config reaches Node's module internals.
const forksOnlySpecs = ['__tests__/metro-resolver.spec.ts']

export default defineConfig({
    plugins: [
        // Metro compiles every .svg import to a component; svgr's default only
        // does so for `?react`. The root flattens the array `style` and maps
        // testID the way react-native-svg does.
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
            ...redirections,
            ...singletons,
            ...tsconfigPathAliases(path.resolve(__dirname, './tsconfig.json')),
            // Vitest-only shorthand for `src/`: Metro and Babel don't resolve it, so app code must not use it.
            { find: '@', replacement: path.resolve(__dirname, './src') },
            ...workspaceSourceAliases({
                packageRoots: [
                    path.join(monorepoRoot, 'packages'),
                    path.join(monorepoRoot, 'extensions'),
                ],
                skipPackages: new Set(redirections.map(({ find }) => find)),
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
    optimizeDeps: {
        esbuildOptions: { loader: { '.js': 'jsx' } },
    },
    test: {
        ...poolConfig,
        globals: true,
        environment: 'jsdom',
        // react-native-web props reaching DOM elements, list keys and act()
        // nudges are known noise; dropping them in the worker keeps them off
        // the worker-to-main console RPC that races teardown.
        onConsoleLog(log: string): boolean | undefined {
            if (
                /React does not recognize the `\w+` prop on a DOM element/.test(
                    log,
                ) ||
                log.includes(
                    'Each child in a list should have a unique "key" prop',
                ) ||
                log.includes('not wrapped in act(')
            ) {
                return false
            }
            return undefined
        },
        server: {
            deps: {
                inline: [/@react-navigation/, /@rneui\//],
            },
        },
        setupFiles: [vmGlobalsSetup, './vitest.setup.ts'],
        exclude: ['**/node_modules/**', '**/dist/**'],
        // `extends: true` concatenates arrays, so `include` lives on each
        // project, never the root, or every spec runs in both.
        projects: [
            {
                extends: true,
                test: {
                    name: 'unit',
                    // Build-config specs (Metro, config plugins) sit beside src/, not in it.
                    include: [
                        'src/**/*.spec.{ts,tsx}',
                        '__tests__/**/*.spec.{ts,tsx}',
                        'plugins/__tests__/**/*.spec.{ts,tsx}',
                    ],
                    exclude: forksOnlySpecs,
                },
            },
            {
                extends: true,
                test: {
                    name: 'unit-forks',
                    pool: 'forks',
                    setupFiles: ['./vitest.setup.ts'],
                    include: forksOnlySpecs,
                },
            },
        ],
    },
})
