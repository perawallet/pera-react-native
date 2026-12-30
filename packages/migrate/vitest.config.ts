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
import { coverageConfig } from '@perawallet/wallet-core-devtools/vitest/coverage'
import {
    poolConfig,
    vmGlobalsSetup,
} from '@perawallet/wallet-core-devtools/vitest/pool'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
    test: {
        ...poolConfig,
        coverage: coverageConfig,
        globals: true,
        environment: 'node',
        setupFiles: [vmGlobalsSetup, './vitest.setup.ts'],
    },
    resolve: {
        conditions: ['default'],
        alias: {
            // Test-only fixture chain, never built or exported.
            '@perawallet/wallet-core-chain-fixture': path.resolve(
                __dirname,
                '../chain-fixture/src',
            ),
            '@perawallet/wallet-core-chain-contract/testing': path.resolve(
                __dirname,
                '../chain-contract/src/__tests__/testing.ts',
            ),
            '@perawallet/wallet-extension-provider': path.resolve(
                __dirname,
                '../../extensions/provider/src/index.ts',
            ),
            '@perawallet/wallet-extension-connections': path.resolve(
                __dirname,
                '../../extensions/connections/src/index.ts',
            ),
            '@perawallet/wallet-extension-platform-driver': path.resolve(
                __dirname,
                '../../extensions/platform-driver/src/index.ts',
            ),
            // Before the bare specifier: an alias key also prefix-matches its subpaths.
            '@perawallet/wallet-extension-platform/test-utils': path.resolve(
                __dirname,
                '../../extensions/platform/src/test-utils/index.ts',
            ),
            '@perawallet/wallet-extension-platform': path.resolve(
                __dirname,
                '../../extensions/platform/src/index.ts',
            ),
            // The walletconnect barrel drags in RN-only deps that do not
            // resolve here, so the two pure helpers this package's migrator
            // shares with the blob importer are aliased to source.
            '@perawallet/wallet-core-walletconnect/shared/peer': path.resolve(
                __dirname,
                '../walletconnect/src/shared/peer.ts',
            ),
            '@perawallet/wallet-core-walletconnect/v1/connection': path.resolve(
                __dirname,
                '../walletconnect/src/v1/connection.ts',
            ),
            '@perawallet/wallet-core-accounts': path.resolve(
                __dirname,
                '../accounts/src/index.ts',
            ),
            '@perawallet/wallet-core-currencies': path.resolve(
                __dirname,
                '../currencies/src/index.ts',
            ),
            '@perawallet/wallet-core-kms/constants': path.resolve(
                __dirname,
                '../kms/src/constants.ts',
            ),
            '@perawallet/wallet-core-kms': path.resolve(
                __dirname,
                '../kms/src/index.ts',
            ),
            '@perawallet/wallet-core-passkeys/native': path.resolve(
                __dirname,
                '../passkeys/src/native.ts',
            ),
            '@perawallet/wallet-core-passkeys/crypto': path.resolve(
                __dirname,
                '../passkeys/src/crypto.ts',
            ),
            // Must come after the two subpath entries above: plugin-alias
            // matches string keys in order, and a bare-name entry earlier in
            // the list would shadow both `/native` and `/crypto` (same
            // ordering this file already relies on for
            // `wallet-core-kms/constants` before `wallet-core-kms`).
            '@perawallet/wallet-core-passkeys': path.resolve(
                __dirname,
                '../passkeys/src/index.ts',
            ),
            '@perawallet/wallet-core-database/test-utils': path.resolve(
                __dirname,
                '../database/src/test-utils/index.ts',
            ),
            '@perawallet/wallet-core-database': path.resolve(
                __dirname,
                '../database/src/index.ts',
            ),
            '@perawallet/wallet-core-hardware-wallet': path.resolve(
                __dirname,
                '../hardware-wallet/src/index.ts',
            ),
        },
    },
})
