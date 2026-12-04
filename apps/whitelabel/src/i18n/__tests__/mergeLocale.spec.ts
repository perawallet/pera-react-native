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

import { findUnknownKeys, mergeLocale } from '../mergeLocale'

describe('mergeLocale', () => {
    it('replaces only the overridden leaf and leaves the base untouched', () => {
        const base = { home: { title: 'Home', sub: 'Sub' }, other: 'x' }

        const merged = mergeLocale(base, { home: { title: 'Hi' } })

        expect(merged).toEqual({
            home: { title: 'Hi', sub: 'Sub' },
            other: 'x',
        })
        expect(base.home.title).toBe('Home')
    })
})

describe('findUnknownKeys', () => {
    it('returns the dotted path of a typo', () => {
        expect(
            findUnknownKeys(
                { home: { title: 'Home' } },
                { home: { titel: 'x' } },
            ),
        ).toEqual(['home.titel'])
    })
})
