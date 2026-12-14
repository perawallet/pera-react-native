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

// Runs inside the release tag, where it sits at
// `apps/mobile/release-fixture-driver/chain-canary21/`. It resolves modules the
// way the tag's own integration project does, except that the four native
// leaves that persist data are swapped for the recording stand-ins.

import path from 'path'
import { defineConfig } from 'vitest/config'
import type { Alias } from 'vite'
import react from '@vitejs/plugin-react'
import svgr from 'vite-plugin-svgr'
import { vmGlobalsSetup } from '@perawallet/wallet-core-devtools/vitest/pool'
import {
    type AliasEntry,
    tsconfigPathAliases,
    workspaceSourceAliases,
} from '../../vitest.aliases'

const mobileRoot = path.resolve(__dirname, '../..')
const monorepoRoot = path.resolve(mobileRoot, '../..')
const testUtil = (file: string): string =>
    path.resolve(mobileRoot, 'src/test-utils', file)
const standIn = (file: string): string =>
    path.resolve(__dirname, 'standIns', file)

const standIns: Alias[] = [
    { find: /^react-native-mmkv$/, replacement: standIn('mmkv.ts') },
    { find: /^react-native-keychain$/, replacement: standIn('keychain.ts') },
    {
        find: /^react-native-quick-crypto$/,
        replacement: standIn('quickCrypto.ts'),
    },
    { find: /^expo-sqlite$/, replacement: standIn('expoSqlite.ts') },
    {
        find: '@perawallet/wallet-extension-platform-driver',
        replacement: standIn('capturePlatform.ts'),
    },
]

const redirections: AliasEntry[] = [
    {
        find: '@perawallet/walletconnect',
        replacement: testUtil('walletconnect-client-stub.ts'),
    },
    { find: '@reown/walletkit', replacement: testUtil('walletkit-stub.ts') },
    {
        find: '@walletconnect/core',
        replacement: testUtil('walletkit-stub.ts'),
    },
    {
        find: '@perawallet/wallet-extension-ledger-react-native-usb',
        replacement: testUtil('ledger-extension-stub.ts'),
    },
    {
        find: '@perawallet/wallet-extension-ledger-react-native',
        replacement: testUtil('ledger-extension-stub.ts'),
    },
    {
        find: '@shopify/react-native-skia',
        replacement: testUtil('skia-stub.tsx'),
    },
    {
        find: 'victory-native',
        replacement: testUtil('victory-native-stub.tsx'),
    },
    {
        find: 'expo-linear-gradient',
        replacement: testUtil('expo-linear-gradient-stub.tsx'),
    },
    {
        find: 'react-native-keyboard-controller',
        replacement: testUtil('keyboard-controller-stub.tsx'),
    },
    {
        find: 'react-native-error-boundary',
        replacement: testUtil('error-boundary-stub.tsx'),
    },
]

const singletons: AliasEntry[] = [
    {
        find: 'react-native',
        replacement: path.resolve(mobileRoot, 'node_modules/react-native-web'),
    },
    {
        find: 'react',
        replacement: path.resolve(mobileRoot, 'node_modules/react'),
    },
    {
        find: 'react-dom',
        replacement: path.resolve(mobileRoot, 'node_modules/react-dom'),
    },
    {
        find: '@tanstack/react-query',
        replacement: path.resolve(
            mobileRoot,
            'node_modules/@tanstack/react-query',
        ),
    },
]

// As the tag's own config: these resolve to a built `dist`, so the capture
// runs the same bytes its integration suite does.
const distResolvedPackages = new Set([
    '@perawallet/wallet-core-app-integrity',
    '@perawallet/wallet-core-background',
    '@perawallet/wallet-core-dapp',
    '@perawallet/wallet-core-database',
    '@perawallet/wallet-core-dev-fixtures',
    '@perawallet/wallet-core-hardware-wallet',
    '@perawallet/wallet-core-migrate',
    '@perawallet/wallet-core-passkeys',
    '@perawallet/wallet-core-search',
    '@perawallet/wallet-extension-vault-chrome',
    '@perawallet/wallet-extension-ledger-web-ble',
    '@perawallet/wallet-extension-ledger-web-usb',
    '@perawallet/wallet-extension-passkey-autofill',
    '@perawallet/wallet-extension-platform-chrome',
    '@perawallet/wallet-extension-platform-react-native',
])
const distResolvedRoots = new Set([
    '@perawallet/wallet-core-card',
    '@perawallet/wallet-core-names',
    '@perawallet/wallet-core-projects',
])

// @rneui/base requires its rating images as PNGs inside ESM files.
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

export default defineConfig({
    root: mobileRoot,
    plugins: [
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
            ...redirections,
            ...singletons,
            ...tsconfigPathAliases(path.resolve(mobileRoot, 'tsconfig.json')),
            { find: '@', replacement: path.resolve(mobileRoot, 'src') },
            ...workspaceSourceAliases({
                packageRoots: [
                    path.join(monorepoRoot, 'packages'),
                    path.join(monorepoRoot, 'extensions'),
                ],
                skipPackages: new Set([
                    ...distResolvedPackages,
                    '@perawallet/wallet-extension-platform-driver',
                    ...redirections.map(({ find }) => String(find)),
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
    optimizeDeps: {
        esbuildOptions: { loader: { '.js': 'jsx' } },
    },
    test: {
        globals: true,
        environment: 'jsdom',
        include: ['release-fixture-driver/chain-canary21/capture.run.ts'],
        setupFiles: [
            vmGlobalsSetup,
            path.resolve(mobileRoot, 'vitest.realm-setup.ts'),
            path.resolve(__dirname, 'determinism.setup.ts'),
            path.resolve(__dirname, 'capture.setup.ts'),
        ],
        pool: 'forks',
        maxWorkers: 1,
        testTimeout: 300_000,
        hookTimeout: 120_000,
        server: { deps: { inline: [/@algorandfoundation\//] } },
    },
})
