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

import { describe, test, expect } from 'vitest'
import {
    BANNERS_MODULE_PREFIX,
    getBannersQueryKey,
    getSpotBannersQueryKey,
} from '../querykeys'

describe('banners querykeys', () => {
    test('banners list key is module-scoped and includes deployment + device', () => {
        const key = getBannersQueryKey('live', 'dev-1')
        expect(key.at(0)).toBe(BANNERS_MODULE_PREFIX)
        expect(key).toContainEqual({ deployment: 'live', deviceID: 'dev-1' })
    })

    test('spot banners list key is distinct from regular banners', () => {
        const k1 = getBannersQueryKey('live', 'dev-1')
        const k2 = getSpotBannersQueryKey('live', 'dev-1')
        expect(k1).not.toEqual(k2)
    })
})
