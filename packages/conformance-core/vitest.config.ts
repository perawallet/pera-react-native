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
        // Source, so the setup file's mocks apply: their dist would load
        // react-native storage first. Subpaths before bare names.
        alias: Object.fromEntries(
            Object.entries({
                '@algorandfoundation/react-native-keystore':
                    '../chain-fixture/src/__tests__/keystore-stub.ts',
                // Test-only fixture chain, never built or exported.
                '@perawallet/wallet-core-chain-fixture':
                    '../chain-fixture/src',
                '@perawallet/wallet-core-chain-contract/testing':
                    '../chain-contract/src/__tests__/testing.ts',
                '@perawallet/wallet-core-chain-contract':
                    '../chain-contract/src/index.ts',
                '@perawallet/wallet-core-chain-shared':
                    '../chain-shared/src/index.ts',
                '@perawallet/wallet-core-passkeys/native':
                    '../passkeys/src/native.ts',
                '@perawallet/wallet-core-passkeys/crypto':
                    '../passkeys/src/crypto.ts',
                '@perawallet/wallet-core-passkeys': '../passkeys/src/index.ts',
                '@perawallet/wallet-extension-platform-driver':
                    '../../extensions/platform-driver/src/index.ts',
                '@perawallet/wallet-extension-provider':
                    '../../extensions/provider/src/index.ts',
            }).map(([name, file]) => [name, path.resolve(__dirname, file)]),
        ),
    },
})
