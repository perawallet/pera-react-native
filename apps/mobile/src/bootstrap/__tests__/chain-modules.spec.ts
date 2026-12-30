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

import { describe, expect, it } from 'vitest'
import { CHAIN_IDS, type ChainId } from '@perawallet/wallet-core-chain-contract'
import {
    CHAIN_PACKAGES,
    chainIdsOf,
} from '../../../../../tools/dev/chain-packages.cjs'
import { chainModules } from '../chain-modules.generated'

const declaredChains = CHAIN_PACKAGES.flatMap(chainPackage =>
    chainIdsOf(chainPackage).map(
        chainId => [chainId as ChainId, chainPackage] as const,
    ),
)

const idsAndTiers = (
    networks: readonly { id: string; tier: string }[],
): { id: string; tier: string }[] =>
    networks.map(({ id, tier }) => ({ id, tier }))

describe('chainModules', () => {
    it('holds a module for every chain id, Algorand first', () => {
        const registered = Object.keys(chainModules)

        expect([...registered].sort()).toEqual([...CHAIN_IDS].sort())
        expect(registered[0]).toBe('algorand')
    })

    // The build reads the package's chain-package.cjs, the app its runtime
    // descriptor.
    it.each(declaredChains)(
        "gives %s the descriptor its package's chain-package.cjs declares",
        (chainId, chainPackage) => {
            const descriptor = chainModules[chainId]?.descriptor

            expect(descriptor?.id).toBe(chainId)
            expect(descriptor?.family).toBe(chainPackage.family)
            expect(descriptor?.uriSchemes).toEqual(chainPackage.uriSchemes)
            expect(idsAndTiers(descriptor?.networks ?? [])).toEqual(
                idsAndTiers(chainPackage.networks[chainId]),
            )
        },
    )
})
