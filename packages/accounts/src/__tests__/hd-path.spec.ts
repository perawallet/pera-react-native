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
import {
    buildHdPath,
    type HdPathTemplate,
} from '@perawallet/wallet-core-chain-contract'
import {
    FOUR_LEVEL_HD_PATH,
    PURPOSE_HD_PATHS,
    testHdPath,
} from '@perawallet/wallet-core-chain-contract/testing'
import {
    assertHdPathMatches,
    findHdPathIndex,
    hdPathMatchesIndex,
    parseHdPath,
} from '../hd-path'

const FIVE_LEVEL = testHdPath({ coinType: 60 })
const [, BIP84] = PURPOSE_HD_PATHS
/** Holds the account where `FIVE_LEVEL` holds the key index. */
const SHIFTED: HdPathTemplate = {
    ...FIVE_LEVEL,
    segments: [
        { value: 0, isHardened: true },
        { value: 0, isHardened: false },
        {
            index: 'account',
            isHardened: false,
            walk: { gapLimit: 5, indexLimit: 50 },
        },
    ],
}

describe('parseHdPath', () => {
    it.each([
        ["m/44'/60'/2'/0/7"],
        ['44h/60h/2h/0/7'],
        [" m/44' / 60' /2'/0/ 7 "],
    ])('reads the numbers of %j', path => {
        expect(parseHdPath(path, FIVE_LEVEL)).toEqual([2, 0, 7])
    })

    it('reads a four-level path', () => {
        expect(parseHdPath("m/44'/501'/3'/0'", FOUR_LEVEL_HD_PATH)).toEqual([
            3, 0,
        ])
    })

    it.each(PURPOSE_HD_PATHS)('reads a path on purpose $purpose', template => {
        expect(
            parseHdPath(`m/${template.purpose}'/0'/1'/0/2`, template),
        ).toEqual([1, 0, 2])
    })

    it.each([
        ["m/44'/283'/2'/0/7", 'another coin type'],
        ["m/49'/60'/2'/0/7", 'another purpose'],
        ["m/44'/60'/0x2'/0/7", 'a non-decimal index'],
        ["m/44'/60'/2'/0/7/", 'a trailing slash'],
        ["m/44'/60'/2'/0h/7", 'a hardened change'],
    ])('rejects %s (%s) as malformed', path => {
        expect(() => parseHdPath(path, FIVE_LEVEL)).toThrow(
            expect.objectContaining({ reason: 'malformed', hdPath: path }),
        )
    })

    it.each([
        ["m/44'/0'/1'/0/2", BIP84!, 'purpose 44 against another purpose'],
        ["m/44'/501'/3'/0", FOUR_LEVEL_HD_PATH, 'an unhardened last segment'],
    ])('rejects %s as malformed', (path, template) => {
        expect(() => parseHdPath(path, template)).toThrow(
            expect.objectContaining({ reason: 'malformed' }),
        )
    })

    it.each([
        ['five-level', FIVE_LEVEL, 9, [4, 0, 9]],
        ['four-level', FOUR_LEVEL_HD_PATH, 0, [4, 0]],
        ['another purpose', BIP84!, 9, [4, 0, 9]],
    ])(
        'gives back the numbers a %s path was built from',
        (_label, template, keyIndex, numbers) => {
            const path = buildHdPath(template, { account: 4, keyIndex })

            expect(parseHdPath(path, template)).toEqual(numbers)
        },
    )
})

describe('hdPathMatchesIndex', () => {
    it('matches no key index a template has no segment for', () => {
        expect(
            hdPathMatchesIndex(
                "m/44'/501'/2'/0'",
                { account: 2, keyIndex: 1 },
                FOUR_LEVEL_HD_PATH,
            ),
        ).toBe(false)
    })
})

describe('findHdPathIndex', () => {
    it.each([
        ['five-level', FIVE_LEVEL, { account: 4, keyIndex: 9 }],
        ['four-level', FOUR_LEVEL_HD_PATH, { account: 4, keyIndex: 0 }],
    ])(
        'gives back the index a %s path was built from',
        (_label, template, index) => {
            const path = buildHdPath(template, index)

            expect(findHdPathIndex(path, template)).toEqual(index)
        },
    )

    it('reads each number as the index its segment holds', () => {
        expect(findHdPathIndex("m/44'/60'/0'/0/3", SHIFTED)).toEqual({
            account: 3,
            keyIndex: 0,
        })
    })

    it.each([
        ["m/44'/283'/2'/0/7", 'another coin type', FIVE_LEVEL],
        ["m/44'/60'/2'/0'", 'another shape', FIVE_LEVEL],
        ["m/44'/60'/2'/0/7", 'a fixed segment with another value', SHIFTED],
    ])('finds no index for %s (%s)', (path, _label, template) => {
        expect(findHdPathIndex(path, template)).toBeUndefined()
    })
})

describe('assertHdPathMatches', () => {
    it('rejects a path at other coordinates as a mismatch', () => {
        expect(() =>
            assertHdPathMatches(
                "m/44'/60'/2'/0/8",
                { account: 2, keyIndex: 7 },
                FIVE_LEVEL,
            ),
        ).toThrow(expect.objectContaining({ reason: 'mismatch' }))
    })

    it('rejects a path on the internal chain as a mismatch', () => {
        expect(() =>
            assertHdPathMatches(
                "m/44'/60'/2'/1/7",
                { account: 2, keyIndex: 7 },
                FIVE_LEVEL,
            ),
        ).toThrow(expect.objectContaining({ reason: 'mismatch' }))
    })
})
