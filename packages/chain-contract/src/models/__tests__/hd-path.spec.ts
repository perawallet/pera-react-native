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
    FOUR_LEVEL_HD_PATH,
    PURPOSE_HD_PATHS,
    testHdPath,
} from '../../__tests__/hd-paths'
import { HdPathPositionError } from '../../errors'
import { buildHdPath, hdPathHolds } from '../hd-path'

describe('buildHdPath', () => {
    it('marks the hardened segments of a five-level path', () => {
        expect(buildHdPath(testHdPath(), { account: 3, keyIndex: 7 })).toBe(
            "m/44'/9999'/3'/0/7",
        )
    })

    it('builds a four-level path with every segment hardened', () => {
        expect(
            buildHdPath(FOUR_LEVEL_HD_PATH, { account: 3, keyIndex: 0 }),
        ).toBe("m/44'/501'/3'/0'")
    })

    it('builds each purpose a coin declares', () => {
        expect(
            PURPOSE_HD_PATHS.map(template =>
                buildHdPath(template, { account: 1, keyIndex: 2 }),
            ),
        ).toEqual(["m/49'/0'/1'/0/2", "m/84'/0'/1'/0/2", "m/86'/0'/1'/0/2"])
    })

    it('throws for a position the template has no segment for', () => {
        const position = { account: 0, keyIndex: 1 }

        expect(() => buildHdPath(FOUR_LEVEL_HD_PATH, position)).toThrow(
            HdPathPositionError,
        )
        expect(() => buildHdPath(FOUR_LEVEL_HD_PATH, position)).toThrow(
            expect.objectContaining({ position }),
        )
    })
})

describe('hdPathHolds', () => {
    it('holds only key index 0 without a key index segment', () => {
        expect(
            hdPathHolds(FOUR_LEVEL_HD_PATH, { account: 9, keyIndex: 0 }),
        ).toBe(true)
        expect(
            hdPathHolds(FOUR_LEVEL_HD_PATH, { account: 9, keyIndex: 1 }),
        ).toBe(false)
    })

    it('holds only account 0 without an account segment', () => {
        const template = {
            ...testHdPath(),
            segments: testHdPath().segments.filter(
                segment => !('index' in segment && segment.index === 'account'),
            ),
        }

        expect(hdPathHolds(template, { account: 0, keyIndex: 4 })).toBe(true)
        expect(hdPathHolds(template, { account: 1, keyIndex: 4 })).toBe(false)
    })
})
