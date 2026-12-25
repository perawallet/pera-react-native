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

import { DeeplinkType } from '../links'
import {
    DEEPLINK_PAGE_POLICY,
    isOriginGatedDeeplinkType,
} from '../page-initiated-policy'

describe('isOriginGatedDeeplinkType', () => {
    it('lets a page fire only the pure navigation links', () => {
        const pageAllowed = Object.keys(DEEPLINK_PAGE_POLICY).filter(
            type => !isOriginGatedDeeplinkType(type),
        )

        expect(new Set(pageAllowed)).toEqual(
            new Set([
                DeeplinkType.HOME,
                DeeplinkType.CARDS,
                DeeplinkType.STAKING,
                DeeplinkType.DISCOVER_PATH,
                DeeplinkType.DISCOVER_BROWSER,
                DeeplinkType.INTERNAL_BROWSER,
            ]),
        )
    })

    it('gates a type the map does not classify', () => {
        expect(isOriginGatedDeeplinkType('UNCLASSIFIED')).toBe(true)
    })
})
