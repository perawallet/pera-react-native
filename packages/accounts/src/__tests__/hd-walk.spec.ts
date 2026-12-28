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

import { afterEach, describe, expect, it, vi } from 'vitest'
import { logger, PeraNetworkError } from '@perawallet/wallet-core-shared'
import {
    addressCodecs,
    HdPathUnsupportedError,
    type ChainId,
    type DeriveOpts,
    type HdPathTemplate,
} from '@perawallet/wallet-core-chain-contract'
import {
    FOUR_LEVEL_HD_PATH,
    TEST_SIGNING_SCHEMES,
    testHdPath,
} from '@perawallet/wallet-core-chain-contract/testing'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    discoverWalletActivity,
    walkHdTree,
    type HdBatchProbe,
    type ProbedHdIndex,
} from '../hd-walk'
import type { HdIndex, HdIndexLimit } from '../models'
import {
    ALGORAND,
    BASE,
    deriveInMemoryOn,
    ETHEREUM,
    familyHdAddress,
    familyHdKeyId,
    familyHdPublicKey,
    registerChainFamilies,
    type ChainFamilies,
} from './chainFamilies'

const PAUSE_MS = 1000

/** Walks with these gaps in place of the default ones. */
const gaps = (account: number, keyIndex: number) => ({
    walk: {
        account: { gapLimit: account },
        keyIndex: { gapLimit: keyIndex },
    },
})

/** A bounded walk of one path with these index limits. */
const boundedTo = (account: number, keyIndex: number) => ({
    paths: [
        testHdPath(
            {},
            {
                account: { indexLimit: account },
                keyIndex: { indexLimit: keyIndex },
            },
        ),
    ],
    isBounded: true,
})

const probeActiveAt =
    (active: readonly string[]): HdBatchProbe =>
    async indices =>
        indices.map(({ account, keyIndex }) =>
            active.includes(`${account}/${keyIndex}`),
        )

describe('walkHdTree', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('stops an account index after five empty keys and the walk after five empty account indexes', async () => {
        const probe = vi.fn(probeActiveAt([]))

        const found = await walkHdTree({ probe, paths: [testHdPath()] })

        expect(found).toEqual([])
        const probed = probe.mock.calls.flatMap(([indices]) => indices)
        expect(probed).toHaveLength(25)
        expect(Math.max(...probed.map(index => index.account))).toBe(4)
        expect(Math.max(...probed.map(index => index.keyIndex))).toBe(4)
    })

    it('probes only the indexes still needed to close a gap, and finds what a full batch would', async () => {
        const probe = vi.fn(probeActiveAt(['0/0']))

        const found = await walkHdTree({ probe, paths: [testHdPath()] })

        expect(found).toEqual([{ account: 0, keyIndex: 0 }])
        const sizes = probe.mock.calls.map(([indices]) => indices.length)
        // Account 0: keys 0-4, then the one key left to close its gap. Accounts
        // 1-4: five keys each. Then only account 5 closes the account gap.
        expect([...sizes].sort()).toEqual([1, 5, 5, 5, 5, 5, 5])
        expect(sizes.reduce((a, b) => a + b)).toBe(31)
    })

    it('resets the key gap on activity, so a key past the first batch is found', async () => {
        const found = await walkHdTree({
            paths: [testHdPath()],
            probe: probeActiveAt(['0/3', '0/7']),
        })

        expect(found).toEqual([
            { account: 0, keyIndex: 3 },
            { account: 0, keyIndex: 7 },
        ])
    })

    it('keeps both gaps open through the indexes the wallet holds, so a walk of some chains still reaches them', async () => {
        const found = await walkHdTree({
            paths: [testHdPath()],
            probe: probeActiveAt(['7/0', '0/7']),
            heldIndexes: [
                { account: 6, keyIndex: 0 },
                { account: 0, keyIndex: 6 },
            ],
        })

        expect(found).toEqual([
            { account: 0, keyIndex: 7 },
            { account: 7, keyIndex: 0 },
        ])
    })

    it('resets the account gap on activity, so an account after empty ones is found', async () => {
        const found = await walkHdTree({
            paths: [testHdPath()],
            probe: probeActiveAt(['0/0', '4/0', '8/1']),
        })

        expect(found).toEqual([
            { account: 0, keyIndex: 0 },
            { account: 4, keyIndex: 0 },
            { account: 8, keyIndex: 1 },
        ])
    })

    it('keeps the keys an account index found before a later batch of it rejects', async () => {
        const found = await walkHdTree({
            paths: [testHdPath()],
            probe: async indices => {
                if (indices[0].account === 0 && indices[0].keyIndex === 5) {
                    throw new Error('offline')
                }
                return probeActiveAt(['0/0', '0/1', '0/2', '0/3', '0/4'])(
                    indices,
                )
            },
        })

        expect(found).toEqual(
            [0, 1, 2, 3, 4].map(keyIndex => ({ account: 0, keyIndex })),
        )
    })

    it('counts an account index whose probe rejects as empty', async () => {
        const found = await walkHdTree({
            paths: [testHdPath()],
            probe: async indices => {
                if (indices[0].account === 1) throw new Error('offline')
                return probeActiveAt(['0/0', '2/0'])(indices)
            },
        })

        expect(found).toEqual([
            { account: 0, keyIndex: 0 },
            { account: 2, keyIndex: 0 },
        ])
    })

    it('stops at its index limits and warns when every address reads as active', async () => {
        const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
        const probe = vi.fn<HdBatchProbe>(async indices =>
            indices.map(() => true),
        )

        const found = await walkHdTree({
            probe,
            ...boundedTo(50, 20),
        })

        const probed = probe.mock.calls.flatMap(([indices]) => indices)
        expect(probed).toHaveLength(50 * 20)
        expect(found).toHaveLength(50 * 20)
        expect(Math.max(...probed.map(index => index.account))).toBe(49)
        expect(Math.max(...probed.map(index => index.keyIndex))).toBe(19)
        expect(warn).toHaveBeenCalledOnce()
    })

    it('stops at limits that are not a multiple of the gaps without probing past them', async () => {
        const probe = vi.fn<HdBatchProbe>(async indices =>
            indices.map(() => true),
        )

        await walkHdTree({ probe, ...boundedTo(7, 3) })

        const probed = probe.mock.calls.flatMap(([indices]) => indices)
        expect(probed).toHaveLength(7 * 3)
        expect(Math.max(...probed.map(index => index.account))).toBe(6)
        expect(Math.max(...probed.map(index => index.keyIndex))).toBe(2)
    })

    it("reaches past an account index's own held keys without raising the limit on the others", async () => {
        const probe = vi.fn<HdBatchProbe>(async indices =>
            indices.map(() => true),
        )
        vi.spyOn(logger, 'warn').mockImplementation(() => {})

        await walkHdTree({
            probe,
            ...boundedTo(2, 3),
            heldIndexes: [{ account: 0, keyIndex: 6 }],
        })

        const probed = probe.mock.calls.flatMap(([indices]) => indices)
        const highestKeyOn = (account: number) =>
            Math.max(
                ...probed
                    .filter(index => index.account === account)
                    .map(index => index.keyIndex),
            )
        expect(highestKeyOn(0)).toBe(11)
        expect(highestKeyOn(1)).toBe(2)
    })

    it('does not warn when the gaps end the walk', async () => {
        const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})

        await walkHdTree({
            paths: [testHdPath()],
            probe: probeActiveAt(['0/0', '1/4']),
        })

        expect(warn).not.toHaveBeenCalled()
    })

    it('says once that it stopped at a limit, and not when the gaps end it', async () => {
        vi.spyOn(logger, 'warn').mockImplementation(() => {})
        const onLimitReached = vi.fn()
        const onGapsClosed = vi.fn()

        await walkHdTree({
            probe: async indices => indices.map(() => true),
            ...boundedTo(2, 3),
            onLimitReached,
        })
        await walkHdTree({
            probe: probeActiveAt(['0/0', '0/1']),
            ...boundedTo(50, 20),
            onLimitReached: onGapsClosed,
        })

        expect(onLimitReached).toHaveBeenCalledExactlyOnceWith([
            'account',
            'key',
        ])
        expect(onGapsClosed).not.toHaveBeenCalled()
    })

    it('returns the active indexes by account, then key index', async () => {
        const found = await walkHdTree({
            paths: [testHdPath()],
            probe: probeActiveAt(['1/0', '0/2', '0/0', '1/1']),
        })

        expect(found).toEqual<HdIndex[]>([
            { account: 0, keyIndex: 0 },
            { account: 0, keyIndex: 2 },
            { account: 1, keyIndex: 0 },
            { account: 1, keyIndex: 1 },
        ])
    })

    it('probes only key index 0 on a path with no segment for it', async () => {
        const probe = vi.fn(probeActiveAt(['0/0']))

        await walkHdTree({ probe, paths: [FOUR_LEVEL_HD_PATH] })

        const probed = probe.mock.calls.flatMap(([indices]) => indices)
        expect(probed).toHaveLength(6)
        expect(probed.every(({ keyIndex }) => keyIndex === 0)).toBe(true)
    })

    it('walks to the largest gap and limit of each index among the paths', async () => {
        vi.spyOn(logger, 'warn').mockImplementation(() => {})
        const paths = [
            testHdPath(
                {},
                {
                    account: { gapLimit: 1, indexLimit: 3 },
                    keyIndex: { gapLimit: 2, indexLimit: 4 },
                },
            ),
            testHdPath(
                { purpose: 84 },
                {
                    account: { gapLimit: 2, indexLimit: 5 },
                    keyIndex: { gapLimit: 1, indexLimit: 6 },
                },
            ),
        ]
        const inactive = vi.fn(probeActiveAt([]))
        const active = vi.fn<HdBatchProbe>(async indices =>
            indices.map(() => true),
        )

        await walkHdTree({ probe: inactive, paths, isBounded: true })
        await walkHdTree({ probe: active, paths, isBounded: true })

        const probedBy = (probe: typeof active) =>
            probe.mock.calls.flatMap(([indices]) => indices)
        expect(probedBy(inactive)).toHaveLength(2 * 2)
        expect(probedBy(active)).toHaveLength(5 * 6)
    })

    it('probes nothing without a path', async () => {
        const probe = vi.fn(probeActiveAt([]))

        await expect(walkHdTree({ probe, paths: [] })).resolves.toEqual([])

        expect(probe).not.toHaveBeenCalled()
    })
})

describe('discoverWalletActivity on the paths a chain declares', () => {
    const SHORT = { account: { gapLimit: 1 }, keyIndex: { gapLimit: 2 } }
    const [BIP49, BIP84, BIP86] = [49, 84, 86].map(purpose =>
        testHdPath(
            {
                scheme: TEST_SIGNING_SCHEMES.secp256k1,
                purpose,
                coinType: 60,
            },
            SHORT,
        ),
    )

    const reportActive = (
        families: ChainFamilies,
        chainId: ChainId,
        active: readonly string[],
    ) =>
        families.checkActivity
            .get(chainId)!
            .mockImplementation(
                async (probed: string[]) =>
                    new Map(probed.map(a => [a, active.includes(a)])),
            )

    const registerPurposes = (active: readonly string[]) => {
        const families = registerChainFamilies([ETHEREUM], [], {
            hdPaths: new Map([[ETHEREUM, [BIP49!, BIP84!, BIP86!]]]),
        })
        reportActive(families, ETHEREUM, active)
        return families
    }

    it('asks every path in one call per batch, and activity past the first path keeps the gap open', async () => {
        const address = familyHdAddress('evm', 0, 1, BIP84)
        const families = registerPurposes([address])
        const onFound = vi.fn()

        const probed = await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ETHEREUM],
            onFound,
        })

        const asked = families.checkActivity
            .get(ETHEREUM)!
            .mock.calls.map(([addresses]) => addresses.length)
        // Keys 0-1, then 2-3 as key 1 reopened the gap, then account 1.
        expect(asked).toEqual([6, 6, 6])
        expect(probed[1]).toEqual({
            index: { account: 0, keyIndex: 1 },
            derived: {
                [ETHEREUM]: {
                    address: familyHdAddress('evm', 0, 1),
                    keyPairId: familyHdKeyId('seed', 'evm', 0, 1),
                },
            },
            active: {},
            activeOnOtherPaths: [{ chainId: ETHEREUM, hdPath: BIP84, address }],
        })
        expect(probed[0]).not.toHaveProperty('activeOnOtherPaths')
        expect(onFound).not.toHaveBeenCalled()
    })

    it('drops every key derived on another path, active or not', async () => {
        registerPurposes([
            familyHdAddress('evm', 0, 0),
            familyHdAddress('evm', 0, 0, BIP84),
        ])
        const onUnusedKeys = vi.fn(async () => {})

        await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ETHEREUM],
            onUnusedKeys,
        })

        expect(onUnusedKeys.mock.calls[0]).toEqual([
            [
                familyHdKeyId('seed', 'evm', 0, 0, BIP84),
                familyHdKeyId('seed', 'evm', 0, 0, BIP86),
                familyHdKeyId('seed', 'evm', 0, 1),
                familyHdKeyId('seed', 'evm', 0, 1, BIP84),
                familyHdKeyId('seed', 'evm', 0, 1, BIP86),
            ],
        ])
    })

    it('drops the keys of other paths once the walk ends, even when their batch threw', async () => {
        registerChainFamilies([ETHEREUM, ALGORAND], [], {
            walk: SHORT,
            hdPaths: new Map([[ETHEREUM, [BIP49!, BIP84!]]]),
        })
        vi.spyOn(
            addressCodecs.get(ALGORAND),
            'fromPublicKey',
        ).mockImplementation(() => {
            throw new Error('codec')
        })
        const onUnusedKeys = vi.fn(async () => {})

        await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ETHEREUM, ALGORAND],
            onUnusedKeys,
        })

        expect(onUnusedKeys.mock.calls).toEqual([
            [
                [
                    familyHdKeyId('seed', 'evm', 0, 0, BIP84),
                    familyHdKeyId('seed', 'evm', 0, 1, BIP84),
                ],
            ],
        ])
    })

    /** Replaces an EVM chain's derivation: `pathOf` names the path its key and id come from. */
    const deriveFrom = (
        families: ChainFamilies,
        chainId: ChainId,
        pathOf: (opts: DeriveOpts) => HdPathTemplate | undefined,
        coordinatesOf: (opts: DeriveOpts, index: HdIndex) => HdIndex = (
            _opts,
            index,
        ) => index,
    ) =>
        vi
            .mocked(families.derivations.get(chainId)!.deriveAccount)
            .mockImplementation(
                async (_kms, seedRef, account, keyIndex, opts) => {
                    const from = coordinatesOf(opts, { account, keyIndex })
                    const key = [
                        'evm',
                        from.account,
                        from.keyIndex,
                        pathOf(opts),
                    ] as const
                    return {
                        keyPairId: familyHdKeyId(seedRef, ...key),
                        publicKey: familyHdPublicKey(...key),
                        address: familyHdAddress(...key),
                    }
                },
            )

    const droppedBy = (onUnusedKeys: {
        mock: { calls: unknown[][] }
    }): unknown[] => onUnusedKeys.mock.calls.flat(2)

    const registerPathIgnored = () => {
        const families = registerChainFamilies([ETHEREUM], [], {
            hdPaths: new Map([[ETHEREUM, [BIP49!, BIP84!]]]),
        })
        deriveFrom(families, ETHEREUM, () => undefined)
        reportActive(families, ETHEREUM, [familyHdAddress('evm', 0, 0)])
        return families
    }

    it('keeps the key of a found account that an extra path gets back', async () => {
        registerPathIgnored()
        const onUnusedKeys = vi.fn(async (_keyPairIds: string[]) => {})

        await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ETHEREUM],
            onUnusedKeys,
        })

        expect(droppedBy(onUnusedKeys)).not.toContain(
            familyHdKeyId('seed', 'evm', 0, 0),
        )
        expect(droppedBy(onUnusedKeys)).toContain(
            familyHdKeyId('seed', 'evm', 0, 1),
        )
    })

    it('keeps the key of a found account that was derived in memory', async () => {
        registerPathIgnored()
        deriveInMemoryOn(ETHEREUM)
        const onUnusedKeys = vi.fn(async (_keyPairIds: string[]) => {})

        await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ETHEREUM],
            rootKey: new Uint8Array([1, 2, 3]),
            onUnusedKeys,
        })

        expect(droppedBy(onUnusedKeys)).not.toContain(
            familyHdKeyId('seed', 'evm', 0, 0),
        )
    })

    it.each([
        ['Ethereum first', [ETHEREUM, BASE]],
        ['Base first', [BASE, ETHEREUM]],
    ])(
        'keeps the key of a path one chain has first and another has extra, %s',
        async (_label, chainIds) => {
            const families = registerChainFamilies(chainIds, [], {
                hdPaths: new Map([
                    [ETHEREUM, [BIP49!]],
                    [BASE, [BIP84!, BIP49!]],
                ]),
            })
            deriveFrom(families, ETHEREUM, () => BIP49)
            deriveFrom(families, BASE, opts => opts.hdPath ?? BIP84)
            reportActive(families, ETHEREUM, [
                familyHdAddress('evm', 0, 0, BIP49),
            ])
            const onUnusedKeys = vi.fn(async (_keyPairIds: string[]) => {})

            const probed = await discoverWalletActivity({
                walletId: 'seed',
                chainIds,
                onUnusedKeys,
            })

            const found = probed[0]!.active[ETHEREUM]!.keyPairId
            expect(found).toBeDefined()
            expect(droppedBy(onUnusedKeys)).not.toContain(found)
            expect(droppedBy(onUnusedKeys)).toContain(
                familyHdKeyId('seed', 'evm', 0, 0, BIP84),
            )
        },
    )

    // Base's extra path `m/44'/60'/0'/0/{account}` at account 1 is Ethereum's
    // first path at key index 1.
    const registerShifted = () => {
        const walk = { account: { gapLimit: 2 }, keyIndex: { gapLimit: 1 } }
        const evm = { scheme: TEST_SIGNING_SCHEMES.secp256k1, coinType: 60 }
        const first = testHdPath(evm, walk)
        const basePath = testHdPath({ ...evm, purpose: 49 }, walk)
        const shifted: HdPathTemplate = {
            ...first,
            segments: [
                { value: 0, isHardened: true },
                { value: 0, isHardened: false },
                {
                    index: 'account',
                    isHardened: false,
                    walk: { gapLimit: 2, indexLimit: 50 },
                },
            ],
        }
        const families = registerChainFamilies([ETHEREUM, BASE], [], {
            hdPaths: new Map([
                [ETHEREUM, [first]],
                [BASE, [basePath, shifted]],
            ]),
        })
        // A keystore gives one key per path, so the extra path gets Ethereum's.
        deriveFrom(
            families,
            BASE,
            opts => (opts.hdPath ? undefined : basePath),
            (opts, index) =>
                opts.hdPath ? { account: 0, keyIndex: index.account } : index,
        )
        return { families, sharedKeyId: familyHdKeyId('seed', 'evm', 0, 1) }
    }

    it('keeps a key another account index drops before its own index reads it as active', async () => {
        const { families, sharedKeyId } = registerShifted()
        reportActive(families, ETHEREUM, [
            familyHdAddress('evm', 0, 0),
            familyHdAddress('evm', 0, 1),
        ])
        const onUnusedKeys = vi.fn(async (_keyPairIds: string[]) => {})

        const probed = await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ETHEREUM, BASE],
            onUnusedKeys,
        })

        const found = probed.find(
            ({ index }) => index.account === 0 && index.keyIndex === 1,
        )!.active[ETHEREUM]!.keyPairId
        expect(found).toBe(sharedKeyId)
        expect(droppedBy(onUnusedKeys)).not.toContain(found)
    })

    it('drops a key held back for another index once the walk ends, when none finds it', async () => {
        const { sharedKeyId } = registerShifted()
        const onUnusedKeys = vi.fn(async (_keyPairIds: string[]) => {})

        await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ETHEREUM, BASE],
            onUnusedKeys,
        })

        const batches = onUnusedKeys.mock.calls.map(([ids]) => ids)
        expect(batches.slice(0, -1).flat()).not.toContain(sharedKeyId)
        expect(batches.at(-1)).toContain(sharedKeyId)
    })

    it('finds the other accounts when a chain rejects one of its paths', async () => {
        const families = registerChainFamilies([ETHEREUM, ALGORAND], [], {
            walk: SHORT,
            hdPaths: new Map([[ETHEREUM, [BIP49!, BIP84!]]]),
        })
        deriveFrom(families, ETHEREUM, opts => {
            if (opts.hdPath) {
                throw new HdPathUnsupportedError(ETHEREUM, opts.hdPath)
            }
            return undefined
        })
        reportActive(families, ETHEREUM, [familyHdAddress('evm', 0, 0)])
        reportActive(families, ALGORAND, [familyHdAddress('algorand', 1, 0)])
        const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})

        const probed = await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ETHEREUM, ALGORAND],
        })

        expect(
            probed.flatMap(({ index, active }) =>
                Object.keys(active).map(chainId => [index, chainId]),
            ),
        ).toEqual([
            [{ account: 0, keyIndex: 0 }, ETHEREUM],
            [{ account: 1, keyIndex: 0 }, ALGORAND],
        ])
        expect(warn.mock.calls).toEqual([
            [
                'Wallet discovery derivation failed',
                {
                    chainId: ETHEREUM,
                    error: expect.any(HdPathUnsupportedError),
                },
            ],
        ])
        warn.mockRestore()
    })

    it.each([
        ['Ethereum first', [ETHEREUM, BASE]],
        ['Base first', [BASE, ETHEREUM]],
    ])(
        'finds an account on a path another chain of the family rejects, %s',
        async (_label, chainIds) => {
            const families = registerChainFamilies(chainIds, [], {
                hdPaths: new Map([
                    [ETHEREUM, [BIP49!]],
                    [BASE, [BIP84!, BIP49!]],
                ]),
            })
            deriveFrom(families, ETHEREUM, () => BIP49)
            deriveFrom(families, BASE, opts => {
                if (opts.hdPath) {
                    throw new HdPathUnsupportedError(BASE, opts.hdPath)
                }
                return BIP84
            })
            reportActive(families, ETHEREUM, [
                familyHdAddress('evm', 0, 0, BIP49),
            ])
            const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})

            const probed = await discoverWalletActivity({
                walletId: 'seed',
                chainIds,
            })

            expect(probed[0]!.active[ETHEREUM]).toBeDefined()
            expect(warn.mock.calls).toEqual([
                [
                    'Wallet discovery derivation failed',
                    {
                        chainId: BASE,
                        error: expect.any(HdPathUnsupportedError),
                    },
                ],
            ])
            warn.mockRestore()
        },
    )

    it.each([
        ['Ethereum first', [ETHEREUM, BASE]],
        ['Base first', [BASE, ETHEREUM]],
    ])(
        'probes an extra path another chain of the family rejects, %s',
        async (_label, chainIds) => {
            const families = registerChainFamilies(chainIds, [], {
                hdPaths: new Map([
                    [ETHEREUM, [BIP49!, BIP86!]],
                    [BASE, [BIP84!, BIP86!]],
                ]),
            })
            deriveFrom(families, ETHEREUM, opts => {
                if (opts.hdPath) {
                    throw new HdPathUnsupportedError(ETHEREUM, opts.hdPath)
                }
                return BIP49
            })
            deriveFrom(families, BASE, opts => opts.hdPath ?? BIP84)
            const address = familyHdAddress('evm', 0, 0, BIP86)
            reportActive(families, BASE, [address])
            const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})

            const probed = await discoverWalletActivity({
                walletId: 'seed',
                chainIds,
            })

            expect(probed[0]!.activeOnOtherPaths).toEqual([
                { chainId: BASE, hdPath: BIP86, address },
            ])
            expect(warn.mock.calls).toEqual([
                [
                    'Wallet discovery derivation failed',
                    {
                        chainId: ETHEREUM,
                        error: expect.any(HdPathUnsupportedError),
                    },
                ],
            ])
            warn.mockRestore()
        },
    )

    it('reports no activity on another path at an index the walk did not keep', async () => {
        registerPurposes([familyHdAddress('evm', 0, 0, BIP84)])

        const probed = await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ETHEREUM],
            // Rejects each batch after its activity was recorded, so the walk
            // reads an active index as empty.
            onBatchProbed: () => {
                throw new Error('listener')
            },
        })

        expect(probed[0]).not.toHaveProperty('activeOnOtherPaths')
    })

    it('derives only the first path in memory', async () => {
        const families = registerPurposes([])
        const { getPublicKey } = deriveInMemoryOn(ETHEREUM)

        await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ETHEREUM],
            rootKey: new Uint8Array([1, 2, 3]),
        })

        const derivations = vi.mocked(
            families.derivations.get(ETHEREUM)!.deriveAccount,
        ).mock.calls
        expect(getPublicKey).toHaveBeenCalledTimes(2)
        expect(derivations.map(call => call[4].hdPath)).toEqual([
            BIP84,
            BIP86,
            BIP84,
            BIP86,
        ])
    })

    const registerFourLevel = (chainIds: (typeof ALGORAND)[]) =>
        registerChainFamilies(chainIds, [], {
            hdPaths: new Map([[ETHEREUM, [FOUR_LEVEL_HD_PATH]]]),
        })

    it('skips a chain at the positions its path cannot hold, without reading it as failed or partial', async () => {
        const families = registerFourLevel([ALGORAND, ETHEREUM])
        const onProbeSettled = vi.fn()

        const probed = await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ALGORAND, ETHEREUM],
            heldIndexes: [{ account: 0, keyIndex: 6 }],
            onProbeSettled,
        })

        const outcomes = onProbeSettled.mock.calls
            .filter(([chainId]) => chainId === ETHEREUM)
            .map(([, outcome]) => outcome)
        expect(new Set(outcomes)).toEqual(new Set(['answered']))
        for (const { index, derived } of probed) {
            expect(derived[ETHEREUM] !== undefined).toBe(index.keyIndex === 0)
        }
        for (const [addresses] of families.checkActivity.get(ETHEREUM)!.mock
            .calls) {
            expect(addresses).not.toEqual([])
        }
    })

    const walkFourLevelAllActive = async (heldIndexes?: HdIndex[]) => {
        const families = registerFourLevel([ETHEREUM])
        families.checkActivity
            .get(ETHEREUM)!
            .mockImplementation(
                async (probed: string[]) =>
                    new Map(probed.map(address => [address, true])),
            )
        vi.spyOn(logger, 'warn').mockImplementation(() => {})
        const onLimitReached = vi.fn()
        const probed = await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ETHEREUM],
            heldIndexes,
            onLimitReached,
        })
        return {
            highestAccount: Math.max(
                ...probed.map(({ index }) => index.account),
            ),
            highestKeyIndex: Math.max(
                ...probed.map(({ index }) => index.keyIndex),
            ),
            reachedLimits: onLimitReached.mock.calls[0]?.[0],
        }
    }

    it('never reports a key index limit for a path with no key index', async () => {
        await expect(walkFourLevelAllActive()).resolves.toEqual({
            highestAccount: 49,
            highestKeyIndex: 0,
            reachedLimits: ['account'],
        })
    })

    it('walks key index 0 only on such a path, however high the held key indexes', async () => {
        await expect(
            walkFourLevelAllActive([{ account: 0, keyIndex: 7 }]),
        ).resolves.toMatchObject({ highestKeyIndex: 0 })
    })
})

describe('discoverWalletActivity', () => {
    afterEach(() => {
        vi.useRealTimers()
    })

    const activeOn = (
        families: ReturnType<typeof registerChainFamilies>,
        chainId: typeof ALGORAND,
        addresses: readonly string[],
    ) =>
        families.checkActivity
            .get(chainId)!
            .mockImplementation(
                async (probed: string[]) =>
                    new Map(probed.map(a => [a, addresses.includes(a)])),
            )

    const activeIndexes = (probed: ProbedHdIndex[]) =>
        probed.flatMap(({ index, active }) =>
            Object.keys(active).length > 0
                ? [[index, Object.keys(active)]]
                : [],
        )

    it('finds an index active on one chain only, holding just that chain', async () => {
        const families = registerChainFamilies([ALGORAND, ETHEREUM])
        activeOn(families, ALGORAND, [familyHdAddress('algorand', 0, 0)])
        activeOn(families, ETHEREUM, [familyHdAddress('evm', 2, 0)])

        const probed = await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ALGORAND, ETHEREUM],
        })

        expect(
            probed.filter(({ active }) => Object.keys(active).length > 0),
        ).toEqual([
            expect.objectContaining({
                index: { account: 0, keyIndex: 0 },
                active: {
                    [ALGORAND]: {
                        address: familyHdAddress('algorand', 0, 0),
                        keyPairId: familyHdKeyId('seed', 'algorand', 0, 0),
                    },
                },
            }),
            expect.objectContaining({
                index: { account: 2, keyIndex: 0 },
                active: {
                    [ETHEREUM]: {
                        address: familyHdAddress('evm', 2, 0),
                        keyPairId: familyHdKeyId('seed', 'evm', 2, 0),
                    },
                },
            }),
        ])
    })

    it("hands over each batch's unused keys once its probes resolve, keeping the active ones", async () => {
        const families = registerChainFamilies(
            [ALGORAND, ETHEREUM],
            [],
            gaps(1, 2),
        )
        activeOn(families, ALGORAND, [familyHdAddress('algorand', 0, 0)])
        const onUnusedKeys = vi.fn(async () => {})

        await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ALGORAND, ETHEREUM],
            onUnusedKeys,
        })

        expect(onUnusedKeys.mock.calls).toEqual([
            [
                [
                    familyHdKeyId('seed', 'evm', 0, 0),
                    familyHdKeyId('seed', 'algorand', 0, 1),
                    familyHdKeyId('seed', 'evm', 0, 1),
                ],
            ],
            [
                [
                    familyHdKeyId('seed', 'algorand', 0, 2),
                    familyHdKeyId('seed', 'evm', 0, 2),
                ],
            ],
            [
                [
                    familyHdKeyId('seed', 'algorand', 1, 0),
                    familyHdKeyId('seed', 'evm', 1, 0),
                    familyHdKeyId('seed', 'algorand', 1, 1),
                    familyHdKeyId('seed', 'evm', 1, 1),
                ],
            ],
        ])
    })

    const walkEveryAddressActive = async (
        heldIndexes?: HdIndex[],
        extendLimits?: HdIndexLimit[],
    ) => {
        const families = registerChainFamilies([ALGORAND])
        families.checkActivity
            .get(ALGORAND)!
            .mockImplementation(
                async (probed: string[]) =>
                    new Map(probed.map(address => [address, true])),
            )
        const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
        const probed = await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ALGORAND],
            heldIndexes,
            extendLimits,
        })
        warn.mockRestore()
        return {
            highestAccount: Math.max(
                ...probed.map(({ index }) => index.account),
            ),
            highestKeyIndex: Math.max(
                ...probed.map(({ index }) => index.keyIndex),
            ),
        }
    }

    it('stops at its hard limits when a node reports every address active', async () => {
        await expect(walkEveryAddressActive()).resolves.toEqual({
            highestAccount: 49,
            highestKeyIndex: 19,
        })
    })

    const walkFirstAccountAllActive = async (
        options: {
            heldIndexes?: HdIndex[]
            extendLimits?: HdIndexLimit[]
        } = {},
    ) => {
        const families = registerChainFamilies([ALGORAND])
        families.checkActivity
            .get(ALGORAND)!
            .mockImplementation(
                async (probed: string[]) =>
                    new Map(
                        probed.map(address => [
                            address,
                            Array.from({ length: 100 }, (_, keyIndex) =>
                                familyHdAddress('algorand', 0, keyIndex),
                            ).includes(address),
                        ]),
                    ),
            )
        const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
        const onLimitReached = vi.fn()
        const probed = await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ALGORAND],
            onLimitReached,
            ...options,
        })
        warn.mockRestore()
        return {
            highestKeyIndex: Math.max(
                ...probed.map(({ index }) => index.keyIndex),
            ),
            reachedLimits: onLimitReached.mock.calls[0]?.[0] ?? [],
        }
    }

    it('says when it stopped at the key index limit with keys still active', async () => {
        await expect(walkFirstAccountAllActive()).resolves.toEqual({
            highestKeyIndex: 19,
            reachedLimits: ['key'],
        })
    })

    it('reaches past the highest key index the wallet already holds', async () => {
        await expect(
            walkFirstAccountAllActive({
                heldIndexes: [{ account: 0, keyIndex: 29 }],
            }),
        ).resolves.toEqual({ highestKeyIndex: 34, reachedLimits: ['key'] })
    })

    it('scans one more key index limit past what it holds when asked to scan further', async () => {
        await expect(
            walkFirstAccountAllActive({
                heldIndexes: [{ account: 0, keyIndex: 19 }],
                extendLimits: ['key'],
            }),
        ).resolves.toEqual({ highestKeyIndex: 44, reachedLimits: ['key'] })
    })

    it('raises only the limit it is asked to, so a key limit scan never widens the account walk', async () => {
        await expect(
            walkEveryAddressActive(undefined, ['key']),
        ).resolves.toEqual({
            highestAccount: 49,
            highestKeyIndex: 39,
        })
    })

    it('reaches past the highest account index the wallet already holds', async () => {
        await expect(
            walkEveryAddressActive([{ account: 59, keyIndex: 0 }]),
        ).resolves.toEqual({
            highestAccount: 64,
            highestKeyIndex: 19,
        })
    })

    it('reports every index it probed with the keys it derived there, inactive ones included', async () => {
        registerChainFamilies([ALGORAND, ETHEREUM], [], gaps(1, 2))

        const probed = await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ALGORAND, ETHEREUM],
        })

        expect(activeIndexes(probed)).toEqual([])
        expect(
            probed.map(({ index, derived }) => [
                index,
                Object.values(derived).map(entry => entry!.keyPairId),
            ]),
        ).toEqual([
            [
                { account: 0, keyIndex: 0 },
                [
                    familyHdKeyId('seed', 'algorand', 0, 0),
                    familyHdKeyId('seed', 'evm', 0, 0),
                ],
            ],
            [
                { account: 0, keyIndex: 1 },
                [
                    familyHdKeyId('seed', 'algorand', 0, 1),
                    familyHdKeyId('seed', 'evm', 0, 1),
                ],
            ],
        ])
    })

    it('derives a chain that reads public keys from the root key in memory, saving no key for it', async () => {
        const families = registerChainFamilies(
            [ALGORAND, ETHEREUM],
            [],
            gaps(1, 1),
        )
        const { createPublicKeyGetter } = deriveInMemoryOn(ALGORAND)
        activeOn(families, ALGORAND, [familyHdAddress('algorand', 0, 0)])
        const rootKey = new Uint8Array([1, 2, 3])

        const probed = await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ALGORAND, ETHEREUM],
            rootKey,
        })

        expect(createPublicKeyGetter).toHaveBeenCalledExactlyOnceWith(rootKey)
        expect(
            families.derivations.get(ALGORAND)!.deriveAccount,
        ).not.toHaveBeenCalled()
        expect(
            families.derivations.get(ETHEREUM)!.deriveAccount,
        ).toHaveBeenCalled()
        expect(probed[0].derived).toEqual({
            [ALGORAND]: { address: familyHdAddress('algorand', 0, 0) },
            [ETHEREUM]: {
                address: familyHdAddress('evm', 0, 0),
                keyPairId: familyHdKeyId('seed', 'evm', 0, 0),
            },
        })
        expect(probed[0].active).toEqual({
            [ALGORAND]: { address: familyHdAddress('algorand', 0, 0) },
        })
    })

    it('derives each key once per index, however many chains of its family share it', async () => {
        const families = registerChainFamilies(
            [ALGORAND, ETHEREUM, BASE],
            [],
            gaps(1, 2),
        )

        const probed = await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ALGORAND, ETHEREUM, BASE],
        })

        const evmDerivations = [ETHEREUM, BASE].flatMap(
            chainId =>
                vi.mocked(families.derivations.get(chainId)!.deriveAccount).mock
                    .calls,
        )
        expect(
            evmDerivations.map(([, , account, keyIndex]) => [
                account,
                keyIndex,
            ]),
        ).toEqual([
            [0, 0],
            [0, 1],
        ])
        expect(probed[0].derived[BASE]).toEqual(probed[0].derived[ETHEREUM])
    })

    it('derives a key of its own for a chain of the family with another derivation', async () => {
        const families = registerChainFamilies([ETHEREUM, BASE], [], gaps(1, 1))
        const { chains } = getProvider()
        const ethereum = chains.get(ETHEREUM).descriptor
        const base = chains.get(BASE).descriptor
        const capabilities = chains.capabilities(BASE)
        chains.reset()
        chains.register(ethereum, capabilities)
        chains.register(
            {
                ...base,
                signing: {
                    ...base.signing,
                    schemes: [TEST_SIGNING_SCHEMES.ed25519],
                    hdPaths: [
                        testHdPath(
                            {
                                scheme: TEST_SIGNING_SCHEMES.ed25519,
                                coinType: 60,
                            },
                            gaps(1, 1).walk,
                        ),
                    ],
                },
            },
            capabilities,
        )

        await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ETHEREUM, BASE],
        })

        for (const [chainId, scheme] of [
            [ETHEREUM, TEST_SIGNING_SCHEMES.secp256k1],
            [BASE, TEST_SIGNING_SCHEMES.ed25519],
        ] as const) {
            expect(
                families.derivations.get(chainId)!.deriveAccount,
            ).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'seed', 0, 0, {
                scheme,
                networkId: expect.any(String),
            })
        }
    })

    it("reads a chain whose probe rejects as inactive, keeping the other chains' answers", async () => {
        const families = registerChainFamilies([ETHEREUM, BASE])
        activeOn(families, ETHEREUM, [familyHdAddress('evm', 0, 0)])
        families.checkActivity
            .get(BASE)!
            .mockRejectedValue(new Error('rpc down'))

        const probed = await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ETHEREUM, BASE],
        })

        expect(activeIndexes(probed)).toEqual([
            [{ account: 0, keyIndex: 0 }, [ETHEREUM]],
        ])
    })

    it('reads a chain whose derivation rejects as inactive there', async () => {
        const families = registerChainFamilies([ALGORAND, ETHEREUM])
        activeOn(families, ALGORAND, [familyHdAddress('algorand', 0, 0)])
        activeOn(families, ETHEREUM, [familyHdAddress('evm', 0, 0)])
        vi.mocked(
            families.derivations.get(ETHEREUM)!.deriveAccount,
        ).mockRejectedValue(new Error('keystore locked'))

        const probed = await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ALGORAND, ETHEREUM],
        })

        expect(activeIndexes(probed)).toEqual([
            [{ account: 0, keyIndex: 0 }, [ALGORAND]],
        ])
        expect(probed[0].derived[ETHEREUM]).toBeUndefined()
    })

    describe('onProbeSettled', () => {
        const walkOne = async (
            onProbeSettled: (chainId: string, outcome: string) => void,
        ) =>
            discoverWalletActivity({
                walletId: 'seed',
                chainIds: [ETHEREUM],
                onProbeSettled,
            })

        it('reports answered for a chain that answers every address', async () => {
            const families = registerChainFamilies([ETHEREUM], [], gaps(1, 2))
            activeOn(families, ETHEREUM, [])
            const onProbeSettled = vi.fn()

            await walkOne(onProbeSettled)

            expect(onProbeSettled.mock.calls).toEqual([[ETHEREUM, 'answered']])
        })

        it('reports partial when the answer still leaves an address out after a second ask, which reads as inactive', async () => {
            vi.useFakeTimers()
            const families = registerChainFamilies([ETHEREUM], [], gaps(1, 2))
            const omitted = familyHdAddress('evm', 0, 1)
            const probe = families.checkActivity
                .get(ETHEREUM)!
                .mockImplementation(
                    async (probed: string[]) =>
                        new Map(
                            probed
                                .filter(address => address !== omitted)
                                .map(address => [address, false]),
                        ),
                )
            const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
            const onProbeSettled = vi.fn()

            const walk = walkOne(onProbeSettled)
            await vi.advanceTimersByTimeAsync(PAUSE_MS)
            const probed = await walk

            expect(probe).toHaveBeenCalledTimes(2)
            expect(probe.mock.calls[1]![0]).toEqual([omitted])
            expect(onProbeSettled.mock.calls).toEqual([[ETHEREUM, 'partial']])
            expect(activeIndexes(probed)).toEqual([])
            expect(
                warn.mock.calls.filter(
                    ([message]) =>
                        message ===
                        'Wallet discovery probe left addresses unanswered',
                ),
            ).toEqual([
                [
                    'Wallet discovery probe left addresses unanswered',
                    { chainId: ETHEREUM, unanswered: 1 },
                ],
            ])
        })

        it('asks only the addresses a batch left unanswered once more, and reports answered when they answer', async () => {
            vi.useFakeTimers()
            const families = registerChainFamilies([ETHEREUM], [], gaps(1, 2))
            const missing = familyHdAddress('evm', 0, 1)
            const probe = families.checkActivity
                .get(ETHEREUM)!
                .mockImplementationOnce(
                    async (probed: string[]) =>
                        new Map(
                            probed
                                .filter(address => address !== missing)
                                .map(address => [address, false]),
                        ),
                )
                .mockImplementation(
                    async (probed: string[]) =>
                        new Map(probed.map(address => [address, false])),
                )
            const onProbeSettled = vi.fn()

            const walk = walkOne(onProbeSettled)
            await vi.advanceTimersByTimeAsync(PAUSE_MS)
            await walk

            expect(probe).toHaveBeenCalledTimes(2)
            expect(probe.mock.calls[1]![0]).toEqual([missing])
            expect(onProbeSettled.mock.calls).toEqual([[ETHEREUM, 'answered']])
        })

        it('reports refused when the second ask of the unanswered addresses is refused', async () => {
            vi.useFakeTimers()
            const families = registerChainFamilies([ETHEREUM], [], gaps(1, 2))
            families.checkActivity
                .get(ETHEREUM)!
                .mockImplementationOnce(
                    async (probed: string[]) => new Map([[probed[0]!, false]]),
                )
                .mockRejectedValue(
                    new PeraNetworkError('client', {
                        status: 422,
                        backendCode: 'chain_not_enabled',
                    }),
                )
            vi.spyOn(logger, 'info').mockImplementation(() => {})
            const onProbeSettled = vi.fn()

            const walk = walkOne(onProbeSettled)
            await vi.advanceTimersByTimeAsync(PAUSE_MS)
            await walk

            expect(onProbeSettled.mock.calls).toEqual([[ETHEREUM, 'refused']])
        })

        it('reports partial when one index fails to derive, without asking again', async () => {
            const families = registerChainFamilies([ETHEREUM], [], gaps(1, 2))
            const probe = activeOn(families, ETHEREUM, [])
            vi.mocked(
                families.derivations.get(ETHEREUM)!.deriveAccount,
            ).mockRejectedValueOnce(new Error('keystore locked'))
            vi.spyOn(logger, 'warn').mockImplementation(() => {})
            const onProbeSettled = vi.fn()

            await walkOne(onProbeSettled)

            expect(onProbeSettled.mock.calls).toEqual([[ETHEREUM, 'partial']])
            expect(probe).toHaveBeenCalledOnce()
        })

        it('warns once per chain with the error when a key fails to derive', async () => {
            const families = registerChainFamilies(
                [ALGORAND, ETHEREUM],
                [],
                gaps(1, 3),
            )
            activeOn(families, ALGORAND, [])
            activeOn(families, ETHEREUM, [])
            const error = new Error('keystore locked')
            vi.mocked(
                families.derivations.get(ETHEREUM)!.deriveAccount,
            ).mockRejectedValue(error)
            const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})

            await discoverWalletActivity({
                walletId: 'seed',
                chainIds: [ALGORAND, ETHEREUM],
            })

            expect(
                warn.mock.calls.filter(
                    ([message]) =>
                        message === 'Wallet discovery derivation failed',
                ),
            ).toEqual([
                [
                    'Wallet discovery derivation failed',
                    { chainId: ETHEREUM, error },
                ],
            ])
        })

        it('warns once per chain and reports partial when the in-memory key getter rejects', async () => {
            const families = registerChainFamilies([ETHEREUM], [], gaps(1, 3))
            activeOn(families, ETHEREUM, [])
            const error = new Error('root key wiped')
            const { getPublicKey } = deriveInMemoryOn(ETHEREUM)
            getPublicKey.mockRejectedValue(error)
            const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
            const onProbeSettled = vi.fn()

            await discoverWalletActivity({
                walletId: 'seed',
                chainIds: [ETHEREUM],
                rootKey: new Uint8Array([1, 2, 3]),
                onProbeSettled,
            })

            expect(
                warn.mock.calls.filter(
                    ([message]) =>
                        message === 'Wallet discovery derivation failed',
                ),
            ).toEqual([
                [
                    'Wallet discovery derivation failed',
                    { chainId: ETHEREUM, error },
                ],
            ])
            expect(onProbeSettled.mock.calls[0]).toEqual([ETHEREUM, 'failed'])
        })

        it('reports failed when the probe rejects', async () => {
            const families = registerChainFamilies([ETHEREUM], [], gaps(1, 2))
            families.checkActivity
                .get(ETHEREUM)!
                .mockRejectedValue(new Error('rpc down'))
            const onProbeSettled = vi.fn()

            await walkOne(onProbeSettled)

            expect(onProbeSettled.mock.calls).toEqual([[ETHEREUM, 'failed']])
        })

        it('reports refused, logged as info rather than a warning, when the backend has the chain switched off', async () => {
            const families = registerChainFamilies([ETHEREUM], [], gaps(1, 2))
            families.checkActivity.get(ETHEREUM)!.mockRejectedValue(
                new PeraNetworkError('client', {
                    status: 422,
                    backendCode: 'chain_not_enabled',
                }),
            )
            const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
            const info = vi.spyOn(logger, 'info').mockImplementation(() => {})
            const onProbeSettled = vi.fn()

            await walkOne(onProbeSettled)

            expect(onProbeSettled.mock.calls).toEqual([[ETHEREUM, 'refused']])
            expect(info).toHaveBeenCalledWith(
                'Wallet discovery chain not enabled on the backend',
                { chainId: ETHEREUM },
            )
            expect(warn).not.toHaveBeenCalled()
        })

        it('reports failed when no index derives', async () => {
            const families = registerChainFamilies([ETHEREUM], [], gaps(1, 2))
            vi.mocked(
                families.derivations.get(ETHEREUM)!.deriveAccount,
            ).mockRejectedValue(new Error('keystore locked'))
            const onProbeSettled = vi.fn()

            await walkOne(onProbeSettled)

            expect(onProbeSettled.mock.calls).toEqual([[ETHEREUM, 'failed']])
        })
    })

    it('starts no batch once aborted, and resolves to what it found before', async () => {
        const families = registerChainFamilies([ALGORAND], [], gaps(1, 1))
        const controller = new AbortController()
        const algorandProbe = families.checkActivity
            .get(ALGORAND)!
            .mockImplementation(async (probed: string[]) => {
                controller.abort()
                return new Map(probed.map(address => [address, true]))
            })

        const probed = await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ALGORAND],
            signal: controller.signal,
        })

        expect(algorandProbe).toHaveBeenCalledTimes(1)
        expect(activeIndexes(probed)).toEqual([
            [{ account: 0, keyIndex: 0 }, [ALGORAND]],
        ])
    })

    it('reports each batch once every chain has probed it', async () => {
        const families = registerChainFamilies([ALGORAND], [], gaps(1, 1))
        activeOn(families, ALGORAND, [familyHdAddress('algorand', 0, 0)])
        const onBatchProbed = vi.fn()

        await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ALGORAND],
            onBatchProbed,
        })

        expect(onBatchProbed.mock.calls).toEqual([
            [[{ account: 0, keyIndex: 0 }]],
            [[{ account: 0, keyIndex: 1 }]],
            [[{ account: 1, keyIndex: 0 }]],
        ])
    })

    it('reports a find only once the gaps keep it, never one active past a gap', async () => {
        const families = registerChainFamilies([ALGORAND], [], gaps(1, 2))
        activeOn(families, ALGORAND, [
            familyHdAddress('algorand', 0, 0),
            familyHdAddress('algorand', 0, 3),
        ])
        const onFound = vi.fn()

        await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ALGORAND],
            onFound,
        })

        expect(
            onFound.mock.calls.flatMap(([entries]) =>
                entries.map((entry: { index: HdIndex }) => entry.index),
            ),
        ).toEqual([{ account: 0, keyIndex: 0 }])
    })

    it('stops probing a chain after its Pera lookups fail twice in a row, and keeps walking the others', async () => {
        const families = registerChainFamilies(
            [ALGORAND, ETHEREUM],
            [],
            gaps(1, 1),
        )
        activeOn(families, ALGORAND, [
            familyHdAddress('algorand', 0, 0),
            familyHdAddress('algorand', 1, 0),
        ])
        const ethereumProbe = families.checkActivity
            .get(ETHEREUM)!
            .mockRejectedValue(new PeraNetworkError('server', { status: 503 }))

        vi.useFakeTimers()
        vi.spyOn(logger, 'warn').mockImplementation(() => {})
        const walk = discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ALGORAND, ETHEREUM],
        })
        await vi.advanceTimersByTimeAsync(PAUSE_MS * 3)
        const probed = await walk

        expect(ethereumProbe).toHaveBeenCalledTimes(2)
        expect(activeIndexes(probed)).toEqual([
            [{ account: 0, keyIndex: 0 }, [ALGORAND]],
            [{ account: 1, keyIndex: 0 }, [ALGORAND]],
        ])
    })

    it.each([
        ['a 429', new PeraNetworkError('client', { status: 429 })],
        ['a 503', new PeraNetworkError('server', { status: 503 })],
        ['a timeout', new PeraNetworkError('timeout')],
        ['being offline', new PeraNetworkError('offline')],
    ])(
        'asks a batch once more after a one-second pause when its probe fails with %s, and keeps a chain that then answers',
        async (_, error) => {
            vi.useFakeTimers()
            const families = registerChainFamilies([ETHEREUM], [], gaps(1, 1))
            const probe = activeOn(
                families,
                ETHEREUM,
                [],
            ).mockRejectedValueOnce(error)
            const onProbeSettled = vi.fn()

            const walk = discoverWalletActivity({
                walletId: 'seed',
                chainIds: [ETHEREUM],
                onProbeSettled,
            })
            await vi.advanceTimersByTimeAsync(PAUSE_MS - 1)
            expect(probe).toHaveBeenCalledOnce()
            await vi.advanceTimersByTimeAsync(1)
            await walk

            expect(probe).toHaveBeenCalledTimes(2)
            expect(onProbeSettled.mock.calls).toEqual([[ETHEREUM, 'answered']])
        },
    )

    it('gives the second ask its own idle window', async () => {
        vi.useFakeTimers()
        const families = registerChainFamilies(
            [ALGORAND, ETHEREUM],
            [],
            gaps(1, 1),
        )
        activeOn(families, ALGORAND, [])
        families.checkActivity
            .get(ETHEREUM)!
            .mockImplementationOnce(
                () =>
                    new Promise((_, reject) =>
                        setTimeout(
                            () => reject(new PeraNetworkError('timeout')),
                            5000,
                        ),
                    ),
            )
            .mockImplementationOnce(
                (probed: string[]) =>
                    new Promise(resolve =>
                        setTimeout(
                            () =>
                                resolve(
                                    new Map(
                                        probed.map(address => [
                                            address,
                                            address ===
                                                familyHdAddress('evm', 0, 0),
                                        ]),
                                    ),
                                ),
                            6000,
                        ),
                    ),
            )
        const onProbeSettled = vi.fn()

        const walk = discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ALGORAND, ETHEREUM],
            onProbeSettled,
        })
        await vi.advanceTimersByTimeAsync(5000 + PAUSE_MS + 6000)
        const probed = await walk

        expect(onProbeSettled).not.toHaveBeenCalledWith(ETHEREUM, 'failed')
        expect(activeIndexes(probed)).toEqual([
            [{ account: 0, keyIndex: 0 }, [ETHEREUM]],
        ])
    })

    it('asks nothing more and reports no chain failed when the walk is cancelled during the pause', async () => {
        vi.useFakeTimers()
        const families = registerChainFamilies([ETHEREUM], [], gaps(1, 1))
        const probe = activeOn(families, ETHEREUM, []).mockRejectedValueOnce(
            new PeraNetworkError('timeout'),
        )
        const controller = new AbortController()
        const onProbeSettled = vi.fn()

        const walk = discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ETHEREUM],
            signal: controller.signal,
            onProbeSettled,
        })
        await vi.advanceTimersByTimeAsync(PAUSE_MS / 2)
        controller.abort()
        await vi.advanceTimersByTimeAsync(PAUSE_MS)
        await walk

        expect(probe).toHaveBeenCalledOnce()
        expect(onProbeSettled).not.toHaveBeenCalled()
    })

    it('settles nothing when the walk is cancelled during the pause before the unanswered addresses are asked again', async () => {
        vi.useFakeTimers()
        const families = registerChainFamilies([ETHEREUM], [], gaps(1, 2))
        const probe = families.checkActivity
            .get(ETHEREUM)!
            .mockImplementation(
                async (probed: string[]) => new Map([[probed[0]!, false]]),
            )
        const controller = new AbortController()
        const onProbeSettled = vi.fn()

        const walk = discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ETHEREUM],
            signal: controller.signal,
            onProbeSettled,
        })
        await vi.advanceTimersByTimeAsync(PAUSE_MS / 2)
        controller.abort()
        await vi.advanceTimersByTimeAsync(PAUSE_MS)
        await walk

        expect(probe).toHaveBeenCalledOnce()
        expect(onProbeSettled).not.toHaveBeenCalled()
    })

    it('cuts a second ask that hangs after eight silent seconds of its own, and logs that it was asked twice', async () => {
        vi.useFakeTimers()
        const families = registerChainFamilies(
            [ALGORAND, ETHEREUM],
            [],
            gaps(1, 1),
        )
        activeOn(families, ALGORAND, [])
        const probe = families.checkActivity
            .get(ETHEREUM)!
            .mockRejectedValueOnce(new PeraNetworkError('timeout'))
            .mockImplementation(
                () => new Promise<Map<string, boolean>>(() => {}),
            )
        const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
        const onProbeSettled = vi.fn()

        const walk = discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ALGORAND, ETHEREUM],
            onProbeSettled,
        })
        await vi.advanceTimersByTimeAsync(PAUSE_MS + 7999)
        expect(onProbeSettled).not.toHaveBeenCalledWith(ETHEREUM, 'failed')
        await vi.advanceTimersByTimeAsync(1)
        await walk

        expect(probe).toHaveBeenCalledTimes(2)
        expect(onProbeSettled).toHaveBeenCalledWith(ETHEREUM, 'failed')
        expect(warn).toHaveBeenCalledWith('Wallet discovery probe failed', {
            chainId: ETHEREUM,
            error: expect.any(Error),
            asks: 2,
        })
    })

    it.each([
        [
            'a refusal',
            new PeraNetworkError('client', {
                status: 422,
                backendCode: 'chain_not_enabled',
            }),
        ],
        ['a 4xx', new PeraNetworkError('client', { status: 403 })],
        ['an unclassified error', new Error('rpc down')],
    ])(
        'asks a batch only once when its probe fails with %s',
        async (_, error) => {
            const families = registerChainFamilies([ETHEREUM], [], gaps(1, 1))
            const probe = families.checkActivity
                .get(ETHEREUM)!
                .mockRejectedValue(error)

            await discoverWalletActivity({
                walletId: 'seed',
                chainIds: [ETHEREUM],
            })

            expect(probe).toHaveBeenCalledOnce()
        },
    )

    it('still reports the keys a batch derived when its probe throws', async () => {
        const families = registerChainFamilies(
            [ALGORAND, ETHEREUM],
            [],
            gaps(1, 2),
        )
        families.checkActivity.get(ETHEREUM)!.mockImplementation(() => {
            throw new Error('adapter broke')
        })

        const probed = await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ALGORAND, ETHEREUM],
        })

        expect(
            probed.map(({ index, derived }) => [
                index,
                Object.values(derived).map(entry => entry!.keyPairId),
            ]),
        ).toEqual([
            [
                { account: 0, keyIndex: 0 },
                [
                    familyHdKeyId('seed', 'algorand', 0, 0),
                    familyHdKeyId('seed', 'evm', 0, 0),
                ],
            ],
            [
                { account: 0, keyIndex: 1 },
                [
                    familyHdKeyId('seed', 'algorand', 0, 1),
                    familyHdKeyId('seed', 'evm', 0, 1),
                ],
            ],
        ])
        expect(activeIndexes(probed)).toEqual([])
    })

    describe('a chain that cannot answer in time', () => {
        afterEach(() => {
            vi.useRealTimers()
        })

        const neverAnswers = () => new Promise<Map<string, boolean>>(() => {})

        const walkWithHungChain = async (onProbeSettled = vi.fn()) => {
            vi.useFakeTimers()
            const families = registerChainFamilies(
                [ALGORAND, ETHEREUM],
                [],
                gaps(1, 1),
            )
            activeOn(families, ALGORAND, [
                familyHdAddress('algorand', 0, 0),
                familyHdAddress('algorand', 1, 0),
            ])
            const hungProbe = families.checkActivity
                .get(ETHEREUM)!
                .mockImplementation(neverAnswers)
            const walk = discoverWalletActivity({
                walletId: 'seed',
                chainIds: [ALGORAND, ETHEREUM],
                onProbeSettled,
            })
            await vi.advanceTimersByTimeAsync(8000)
            return { probed: await walk, hungProbe, families, onProbeSettled }
        }

        it('is reported failed after eight silent seconds, keeps the other chains walking and is not probed again', async () => {
            const { probed, hungProbe, onProbeSettled } =
                await walkWithHungChain()

            expect(onProbeSettled).toHaveBeenCalledWith(ETHEREUM, 'failed')
            expect(hungProbe).toHaveBeenCalledOnce()
            expect(activeIndexes(probed)).toEqual([
                [{ account: 0, keyIndex: 0 }, [ALGORAND]],
                [{ account: 1, keyIndex: 0 }, [ALGORAND]],
            ])
        })

        it('has its lookups aborted, while a healthy chain keeps a live signal', async () => {
            const { hungProbe, families } = await walkWithHungChain()

            expect(hungProbe.mock.calls[0]![2]!.aborted).toBe(true)
            expect(
                families.checkActivity
                    .get(ALGORAND)!
                    .mock.calls.every(([, , signal]) => !signal!.aborted),
            ).toBe(true)
        })

        it('is not cut while it keeps answering batches, however long the later ones queued behind the earlier', async () => {
            vi.useFakeTimers()
            const families = registerChainFamilies([ETHEREUM], [], gaps(3, 1))
            let call = 0
            families.checkActivity
                .get(ETHEREUM)!
                .mockImplementation(
                    (probed: string[]) =>
                        new Promise(resolve =>
                            setTimeout(
                                () =>
                                    resolve(
                                        new Map(probed.map(a => [a, false])),
                                    ),
                                ++call * 5000,
                            ),
                        ),
                )
            const onProbeSettled = vi.fn()
            const walk = discoverWalletActivity({
                walletId: 'seed',
                chainIds: [ETHEREUM],
                onProbeSettled,
            })

            // Answers at 5s, 10s and 15s: the third comes more than 8s after
            // the first armed the window, so only the answer at 10s keeps it.
            await vi.advanceTimersByTimeAsync(15000)
            await walk

            expect(onProbeSettled.mock.calls).toEqual([
                [ETHEREUM, 'answered'],
                [ETHEREUM, 'answered'],
                [ETHEREUM, 'answered'],
            ])
        })

        it('is not cut while another chain keeps answering, however long its own first answer takes', async () => {
            vi.useFakeTimers()
            const families = registerChainFamilies(
                [ALGORAND, ETHEREUM],
                [],
                gaps(3, 1),
            )
            const answerAfter = (stepMs: number) => {
                let call = 0
                return (probed: string[]) =>
                    new Promise<Map<string, boolean>>(resolve =>
                        setTimeout(
                            () => resolve(new Map(probed.map(a => [a, false]))),
                            stepMs * ++call,
                        ),
                    )
            }
            // Algorand answers at 4s, 8s and 12s. Ethereum, waiting its turn
            // behind it, first answers at 13s: more than 8s after Algorand's
            // first answer armed the window, so only the later ones keep it.
            families.checkActivity
                .get(ALGORAND)!
                .mockImplementation(answerAfter(4000))
            families.checkActivity
                .get(ETHEREUM)!
                .mockImplementation(
                    (probed: string[]) =>
                        new Promise(resolve =>
                            setTimeout(
                                () =>
                                    resolve(
                                        new Map(probed.map(a => [a, false])),
                                    ),
                                13000,
                            ),
                        ),
                )
            const onProbeSettled = vi.fn()
            const walk = discoverWalletActivity({
                walletId: 'seed',
                chainIds: [ALGORAND, ETHEREUM],
                onProbeSettled,
            })

            await vi.advanceTimersByTimeAsync(13000)
            await walk

            expect(onProbeSettled).not.toHaveBeenCalledWith(
                expect.anything(),
                'failed',
            )
        })

        it('cuts no chain before the first answer, so a link where every network first answers late still finds the active index', async () => {
            vi.useFakeTimers()
            const families = registerChainFamilies(
                [ALGORAND, ETHEREUM],
                [],
                gaps(1, 1),
            )
            const firstAnswerAfter = (delayMs: number, active: string[]) => {
                let isFirst = true
                return (probed: string[]) => {
                    const answer = new Map(
                        probed.map(a => [a, active.includes(a)]),
                    )
                    if (!isFirst) return Promise.resolve(answer)
                    isFirst = false
                    return new Promise<Map<string, boolean>>(resolve =>
                        setTimeout(() => resolve(answer), delayMs),
                    )
                }
            }
            families.checkActivity
                .get(ALGORAND)!
                .mockImplementation(
                    firstAnswerAfter(10000, [
                        familyHdAddress('algorand', 0, 0),
                    ]),
                )
            families.checkActivity
                .get(ETHEREUM)!
                .mockImplementation(firstAnswerAfter(11000, []))
            const onProbeSettled = vi.fn()
            const walk = discoverWalletActivity({
                walletId: 'seed',
                chainIds: [ALGORAND, ETHEREUM],
                onProbeSettled,
            })

            await vi.advanceTimersByTimeAsync(11000)
            const probed = await walk

            expect(onProbeSettled).not.toHaveBeenCalledWith(
                expect.anything(),
                'failed',
            )
            expect(activeIndexes(probed)).toEqual([
                [{ account: 0, keyIndex: 0 }, [ALGORAND]],
            ])
        })

        it('reports no chain failed when the walk is cancelled while one is still silent', async () => {
            vi.useFakeTimers()
            const families = registerChainFamilies(
                [ALGORAND, ETHEREUM],
                [],
                gaps(1, 1),
            )
            activeOn(families, ALGORAND, [])
            families.checkActivity
                .get(ETHEREUM)!
                .mockImplementation(neverAnswers)
            const controller = new AbortController()
            const onProbeSettled = vi.fn()
            const walk = discoverWalletActivity({
                walletId: 'seed',
                chainIds: [ALGORAND, ETHEREUM],
                signal: controller.signal,
                onProbeSettled,
            })

            await vi.advanceTimersByTimeAsync(1000)
            const silentSignal =
                families.checkActivity.get(ETHEREUM)!.mock.calls[0]![2]!
            expect(silentSignal.aborted).toBe(false)
            controller.abort()
            // The silent chain's queued lookups are told to stop at once, not
            // left holding the gate until its idle timer fires.
            expect(silentSignal.aborted).toBe(true)
            await vi.advanceTimersByTimeAsync(8000)
            await walk

            expect(onProbeSettled.mock.calls).toEqual([[ALGORAND, 'answered']])
        })

        it('adds nothing when it answers after being cut', async () => {
            vi.useFakeTimers()
            const families = registerChainFamilies(
                [ALGORAND, ETHEREUM],
                [],
                gaps(1, 1),
            )
            activeOn(families, ALGORAND, [])
            let answerLate: (answer: Map<string, boolean>) => void = () =>
                undefined
            families.checkActivity.get(ETHEREUM)!.mockImplementation(
                (probed: string[]) =>
                    new Promise(resolve => {
                        answerLate = () =>
                            resolve(new Map(probed.map(a => [a, true])))
                    }),
            )
            const walk = discoverWalletActivity({
                walletId: 'seed',
                chainIds: [ALGORAND, ETHEREUM],
            })

            await vi.advanceTimersByTimeAsync(8000)
            answerLate(new Map())

            expect(activeIndexes(await walk)).toEqual([])
        })
    })

    it('aborts the lookups of a chain whose probe failed twice', async () => {
        vi.useFakeTimers()
        const families = registerChainFamilies([ETHEREUM], [], gaps(1, 1))
        const probe = families.checkActivity
            .get(ETHEREUM)!
            .mockRejectedValue(new PeraNetworkError('server', { status: 503 }))
        vi.spyOn(logger, 'warn').mockImplementation(() => {})

        const walk = discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ETHEREUM],
        })
        await vi.advanceTimersByTimeAsync(PAUSE_MS)
        await walk

        expect(probe).toHaveBeenCalledTimes(2)
        expect(probe.mock.calls[1]![2]!.aborted).toBe(true)
    })

    it('keeps a refused chain refused when its other batches then fail on the abort', async () => {
        const families = registerChainFamilies([ETHEREUM], [], gaps(2, 1))
        families.checkActivity
            .get(ETHEREUM)!
            .mockImplementationOnce(
                () =>
                    new Promise((_, reject) =>
                        setTimeout(
                            () =>
                                reject(
                                    new PeraNetworkError('client', {
                                        status: 422,
                                        backendCode: 'chain_not_enabled',
                                    }),
                                ),
                            5,
                        ),
                    ),
            )
            .mockImplementationOnce(
                (_: string[], __: unknown, signal: AbortSignal) =>
                    new Promise((_, reject) =>
                        signal.addEventListener('abort', () =>
                            reject(new Error('Activity lookup abandoned')),
                        ),
                    ),
            )
        const onProbeSettled = vi.fn()

        await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ETHEREUM],
            onProbeSettled,
        })

        expect(onProbeSettled.mock.calls).toEqual([
            [ETHEREUM, 'refused'],
            [ETHEREUM, 'refused'],
        ])
    })

    it('keeps a refused chain refused when another batch of it resolves partly after the abort', async () => {
        const families = registerChainFamilies([ETHEREUM], [], gaps(2, 1))
        families.checkActivity
            .get(ETHEREUM)!
            .mockImplementationOnce(
                () =>
                    new Promise((_, reject) =>
                        setTimeout(
                            () =>
                                reject(
                                    new PeraNetworkError('client', {
                                        status: 422,
                                        backendCode: 'chain_not_enabled',
                                    }),
                                ),
                            5,
                        ),
                    ),
            )
            .mockImplementationOnce(
                () =>
                    new Promise(resolve =>
                        setTimeout(() => resolve(new Map()), 20),
                    ),
            )
        const onProbeSettled = vi.fn()

        await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ETHEREUM],
            onProbeSettled,
        })

        expect(onProbeSettled.mock.calls).toEqual([
            [ETHEREUM, 'refused'],
            [ETHEREUM, 'refused'],
        ])
    })

    it('does not retry a batch once a concurrent batch has cut its chain', async () => {
        const families = registerChainFamilies([ETHEREUM], [], gaps(2, 1))
        const probe = families.checkActivity
            .get(ETHEREUM)!
            .mockRejectedValueOnce(new Error('rpc down'))
            .mockImplementationOnce(
                () =>
                    new Promise((_, reject) =>
                        setTimeout(
                            () => reject(new PeraNetworkError('timeout')),
                            10,
                        ),
                    ),
            )

        await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ETHEREUM],
        })

        expect(probe).toHaveBeenCalledTimes(2)
    })

    it("aborts every chain's lookups but marks none failed when the walk itself is cancelled", async () => {
        const families = registerChainFamilies(
            [ALGORAND, ETHEREUM],
            [],
            gaps(1, 1),
        )
        const controller = new AbortController()
        activeOn(families, ETHEREUM, [])
        const algorandProbe = families.checkActivity
            .get(ALGORAND)!
            .mockImplementation(async (probed: string[]) => {
                controller.abort()
                return new Map(probed.map(address => [address, false]))
            })
        const onProbeSettled = vi.fn()

        await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ALGORAND, ETHEREUM],
            signal: controller.signal,
            onProbeSettled,
        })

        expect(algorandProbe.mock.calls[0]![2]!.aborted).toBe(true)
        expect(onProbeSettled).not.toHaveBeenCalledWith(
            expect.anything(),
            'failed',
        )
    })

    it('logs one timing line per walk, with each chain that answered and each one that was cut', async () => {
        const families = registerChainFamilies(
            [ALGORAND, ETHEREUM],
            [],
            gaps(1, 1),
        )
        families.checkActivity
            .get(ETHEREUM)!
            .mockRejectedValue(new Error('rpc down'))
        const info = vi.spyOn(logger, 'info').mockImplementation(() => {})

        await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ALGORAND, ETHEREUM],
        })

        const timings = info.mock.calls.filter(
            ([message]) => message === 'Wallet discovery walk timings',
        )
        expect(timings).toHaveLength(1)
        expect(timings[0]![1]).toMatchObject({
            probedIndexes: 1,
            chains: { [ALGORAND]: { batches: 1 } },
            cutChains: { [ETHEREUM]: 'failed' },
        })
    })

    it('counts second asks and still-unanswered batches per chain in the timing line', async () => {
        vi.useFakeTimers()
        const families = registerChainFamilies([ETHEREUM], [], gaps(1, 2))
        const omitted = familyHdAddress('evm', 0, 1)
        families.checkActivity
            .get(ETHEREUM)!
            .mockRejectedValueOnce(new PeraNetworkError('timeout'))
            .mockImplementation(
                async (probed: string[]) =>
                    new Map(
                        probed
                            .filter(address => address !== omitted)
                            .map(address => [address, false]),
                    ),
            )
        vi.spyOn(logger, 'warn').mockImplementation(() => {})
        const info = vi.spyOn(logger, 'info').mockImplementation(() => {})

        const walk = discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ETHEREUM],
        })
        await vi.advanceTimersByTimeAsync(PAUSE_MS)
        await walk

        const [, timings] = info.mock.calls.find(
            ([message]) => message === 'Wallet discovery walk timings',
        )!
        expect(timings).toMatchObject({
            retriedChains: { [ETHEREUM]: 1 },
            unansweredChains: { [ETHEREUM]: 1 },
        })
    })

    it('calls onProbeAnswered once per resolved activity probe, never for a rejected one', async () => {
        const families = registerChainFamilies(
            [ALGORAND, ETHEREUM],
            [],
            gaps(1, 2),
        )
        families.checkActivity
            .get(ETHEREUM)!
            .mockRejectedValue(new Error('rpc down'))
        const onProbeAnswered = vi.fn()

        await discoverWalletActivity({
            walletId: 'seed',
            chainIds: [ALGORAND, ETHEREUM],
            onProbeAnswered,
        })

        // Two batches of keys, each answered by Algorand alone.
        expect(onProbeAnswered).toHaveBeenCalledTimes(
            families.checkActivity.get(ALGORAND)!.mock.calls.length,
        )
        expect(onProbeAnswered).toHaveBeenCalled()
    })
})
