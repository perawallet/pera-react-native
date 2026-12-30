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
            '@test-utils': path.resolve(
                __dirname,
                '../../extensions/platform/src/test-utils',
            ),
            // Test-only: lets specs that mock the accounts package wholesale
            // still build accounts with the real constructor.
            '@perawallet/wallet-core-accounts/chain-adapter': path.resolve(
                __dirname,
                '../accounts/src/chain-adapter.ts',
            ),
            '@perawallet/wallet-core-accounts/build-account': path.resolve(
                __dirname,
                '../accounts/src/credentials/buildAccount.ts',
            ),
            // Test-only: the round-trip spec builds a real KMS core over an
            // in-memory secp256k1 keystore.
            '@perawallet/wallet-core-kms/create-kms-core': path.resolve(
                __dirname,
                '../kms/src/core/createKmsCore.ts',
            ),
            // Resolve to source, not dist: the browser dist externalizes
            // node `crypto`, which the mnemonic index codecs rely on.
            '@perawallet/wallet-core-kms/constants': path.resolve(
                __dirname,
                '../kms/src/constants.ts',
            ),
            '@perawallet/wallet-core-kms': path.resolve(
                __dirname,
                '../kms/src/index.ts',
            ),
            '@perawallet/wallet-extension-provider': path.resolve(
                __dirname,
                '../../extensions/provider/src/index.ts',
            ),
            '@perawallet/wallet-extension-platform-driver': path.resolve(
                __dirname,
                '../../extensions/platform-driver/src/index.ts',
            ),
            // Resolve to source, not dist: this package has no build output on
            // a fresh checkout (`dist` is gitignored and `test:unit` bypasses
            // turbo's `^build` graph).
            '@perawallet/wallet-core-passkeys': path.resolve(
                __dirname,
                '../passkeys/src/index.ts',
            ),
            // The fixture imports this package, which has to be the source under test.
            '@perawallet/wallet-core-backup': path.resolve(
                __dirname,
                'src/index.ts',
            ),
        },
    },
})
