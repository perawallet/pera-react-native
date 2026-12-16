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

import path from 'path'
import type { AliasEntry } from './vitest.aliases'

export const mobileRoot = __dirname
export const monorepoRoot = path.resolve(__dirname, '../..')
export const testUtil = (file: string): string =>
    path.resolve(mobileRoot, 'src/test-utils', file)

// Hand-written redirections: each points a specifier somewhere other than its
// own source, and says why. They are listed first, so they win over the
// generated source aliases below.
export const sharedRedirections: AliasEntry[] = [
    {
        // The published expo-linear-gradient build ships untransformed
        // JSX that vitest's parser can't read; swap it for a stub.
        find: 'expo-linear-gradient',
        replacement: testUtil('expo-linear-gradient-stub.tsx'),
    },
    {
        // Skia's Platform module imports `findNodeHandle` from
        // react-native, which is aliased to react-native-web below — no such
        // export, so importing Skia at all fails collection for every suite
        // that reaches a chart.
        find: '@shopify/react-native-skia',
        replacement: testUtil('skia-stub.tsx'),
    },
    {
        // victory-native draws through Skia (see above) and its
        // gestures need a real UI thread. Suites that assert on chart
        // wiring mock it themselves.
        find: 'victory-native',
        replacement: testUtil('victory-native-stub.tsx'),
    },
    {
        // react-native-keyboard-controller ships untranspiled
        // sources that vitest can't parse; tests don't need real
        // keyboard tracking, so route through a passthrough stub.
        find: 'react-native-keyboard-controller',
        replacement: testUtil('keyboard-controller-stub.tsx'),
    },
    {
        // react-native-error-boundary ships untranspiled JSX that
        // vitest can't parse; the stub mirrors its catch/resetError
        // contract so boundary specs stay behavioral.
        find: 'react-native-error-boundary',
        replacement: testUtil('error-boundary-stub.tsx'),
    },
    {
        // `@perawallet/walletconnect` (WC v1 fork) opens a relay socket on
        // construction — no good in jsdom. Route every consumer (including
        // `@perawallet/wallet-core-walletconnect`'s v1 handler) through a stub
        // class that captures `on()` handlers and `approveSession()` calls so
        // integration tests can drive the pairing flow end-to-end. The stub
        // also exports `walletConnectClientStub` for tests to inspect instances.
        find: '@perawallet/walletconnect',
        replacement: testUtil('walletconnect-client-stub.ts'),
    },
    {
        // v2's transport, same reasoning: `useConnectionsProvider`
        // registers the WalletConnect v2 handler, so every suite that
        // mounts `ConnectionsProvider` would otherwise build a real
        // WalletKit and dial the Reown relay. One stub module serves
        // both specifiers — the handler's only imports are
        // `WalletKit`, `Core` and `EXPIRER_EVENTS`.
        find: '@reown/walletkit',
        replacement: testUtil('walletkit-stub.ts'),
    },
    {
        find: '@walletconnect/core',
        replacement: testUtil('walletkit-stub.ts'),
    },
    {
        // Ledger BLE/USB extensions transitively load native bluetooth
        // libraries that don't parse under jsdom. Stub at the
        // extension boundary; HW-wallet tests can override per-test.
        find: '@perawallet/wallet-extension-ledger-react-native-usb',
        replacement: testUtil('ledger-extension-stub.ts'),
    },
    {
        find: '@perawallet/wallet-extension-ledger-react-native',
        replacement: testUtil('ledger-extension-stub.ts'),
    },
]

// Pinned to this app's own copy so an import from another workspace package
// resolves to the same module instance; under pnpm those packages have no
// react-native-web of their own, and a second React breaks hooks.
export const singletons: AliasEntry[] = [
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

// These resolve through node_modules to the package's built `dist` rather
// than to source. Moving one to source changes the code under test, so do it
// on purpose and run the full suite.
export const distResolvedPackages = new Set([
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
// Same, for the root barrel only; their `/test-handlers` still come from source.
export const distResolvedRoots = new Set([
    '@perawallet/wallet-core-card',
    '@perawallet/wallet-core-names',
    '@perawallet/wallet-core-projects',
])

// @rneui/base loads its rating images with CommonJS `require('./x.png')` inside
// ESM files. Once inlined, node would try to parse the PNG as JavaScript, so
// the calls are rewritten to the asset source object React Native would hand back.
export const rneuiImageRequires = {
    name: 'rneui-image-requires',
    transform(code: string, id: string) {
        if (!id.includes('/@rneui/') || !code.includes('.png')) return null
        return code.replace(
            /require\((['"][^'"]+\.png['"])\)/g,
            (_match, source) => `({ uri: ${source} })`,
        )
    },
}
