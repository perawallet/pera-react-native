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

import fs from 'fs'
import path from 'path'
import base from '../locales/en.json'
import { findUnknownKeys, type LocaleTree } from '../mergeLocale'

const brandsDir = path.resolve(__dirname, '../../../brands')

describe('brand locale overrides', () => {
    it.each(fs.readdirSync(brandsDir))(
        '%s only overrides keys in the base',
        id => {
            const file = path.join(brandsDir, id, 'locales/en.json')
            const override = JSON.parse(
                fs.readFileSync(file, 'utf8'),
            ) as LocaleTree

            expect(findUnknownKeys(base as LocaleTree, override)).toEqual([])
        },
    )
})

const strings = (tree: LocaleTree): string[] =>
    Object.values(tree).flatMap(v => (typeof v === 'string' ? [v] : strings(v)))

describe('brand-neutral copy', () => {
    it('never names Pera in the base or any brand override', () => {
        const overrides = fs
            .readdirSync(brandsDir)
            .map(
                id =>
                    JSON.parse(
                        fs.readFileSync(
                            path.join(brandsDir, id, 'locales/en.json'),
                            'utf8',
                        ),
                    ) as LocaleTree,
            )

        const offenders = [base as LocaleTree, ...overrides]
            .flatMap(strings)
            .filter(value => /\bPera\b/i.test(value))

        expect(offenders).toEqual([])
    })
})
