/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
    CHAIN_AGNOSTIC_DIRS,
    isChainPackageName,
    isChainPackageSource,
} from '../shared/chain-packages.js'
import { REPO_ROOT } from './helpers.js'

describe('chain packages', () => {
    it.each([
        '@perawallet/wallet-core-chain-algorand',
        '@perawallet/wallet-core-chain-ethereum',
        '@perawallet/wallet-core-chain-demo',
    ])('takes %s as one chain package', name => {
        expect(isChainPackageName(name)).toBe(true)
    })

    it.each([
        '@perawallet/wallet-core-chain-contract',
        '@perawallet/wallet-core-chain-shared',
        '@perawallet/wallet-core-accounts',
        '@perawallet/wallet-core-chain-demo/signing',
    ])('does not take %s as one chain package', name => {
        expect(isChainPackageName(name)).toBe(false)
    })

    it.each([
        'packages/chain-demo/src/a.ts',
        'lanekeep/__tests__/fixtures/demo/packages/chain-demo/src/a.ts',
    ])('takes %s as chain package source', path => {
        expect(isChainPackageSource(path)).toBe(true)
    })

    it.each([
        'packages/chain-contract/src/a.ts',
        'packages/chain-shared/src/a.ts',
        'packages/swaps/src/chain-demo/src/a.ts',
        'packages/chain-demo/vite.config.ts',
        'old-packages/chain-demo/src/a.ts',
    ])('does not take %s as chain package source', path => {
        expect(isChainPackageSource(path)).toBe(false)
    })

    it('lists only shared directories that still hold a package', () => {
        const missing = CHAIN_AGNOSTIC_DIRS.filter(
            dir =>
                !existsSync(join(REPO_ROOT, 'packages', dir, 'package.json')),
        )

        expect(missing).toEqual([])
    })
})
