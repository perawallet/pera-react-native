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

import type {
    HdPathIndex,
    HdPathTemplate,
    HdWalkPolicy,
} from '../models/hd-path'
import { TEST_SIGNING_SCHEMES } from './signing-schemes'

export type TestHdWalk = Partial<Record<HdPathIndex, Partial<HdWalkPolicy>>>

const ACCOUNT_WALK: HdWalkPolicy = { gapLimit: 5, indexLimit: 50 }
const KEY_INDEX_WALK: HdWalkPolicy = { gapLimit: 5, indexLimit: 20 }

/** `44'/9999'/account'/0/keyIndex`, unless `overrides` says otherwise. */
export const testHdPath = (
    overrides: Partial<Omit<HdPathTemplate, 'segments'>> = {},
    walk: TestHdWalk = {},
): HdPathTemplate => ({
    scheme: TEST_SIGNING_SCHEMES.ed25519,
    purpose: 44,
    coinType: 9999,
    ...overrides,
    segments: [
        {
            index: 'account',
            isHardened: true,
            walk: { ...ACCOUNT_WALK, ...walk.account },
        },
        { value: 0, isHardened: false },
        {
            index: 'keyIndex',
            isHardened: false,
            walk: { ...KEY_INDEX_WALK, ...walk.keyIndex },
        },
    ],
})

/** Hardened segments only, and no segment for a key index. */
export const FOUR_LEVEL_HD_PATH: HdPathTemplate = {
    scheme: { curve: 'ed25519', algorithm: 'eddsa', derivation: 'slip10' },
    purpose: 44,
    coinType: 501,
    segments: [
        { index: 'account', isHardened: true, walk: ACCOUNT_WALK },
        { value: 0, isHardened: true },
    ],
}

/** One coin derived under three purposes. */
export const PURPOSE_HD_PATHS: readonly HdPathTemplate[] = [49, 84, 86].map(
    purpose =>
        testHdPath({
            scheme: TEST_SIGNING_SCHEMES.secp256k1,
            purpose,
            coinType: 0,
        }),
)
