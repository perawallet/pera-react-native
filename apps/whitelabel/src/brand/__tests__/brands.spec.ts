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

import { readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseBrand } from '../schema'
import type { BrandConfig } from '../types'

const brandsDir = path.resolve(__dirname, '../../../brands')
const folders = readdirSync(brandsDir, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)

const load = async (folder: string): Promise<BrandConfig> =>
    (await import(path.join(brandsDir, folder, 'brand'))).brand

describe('shipped brands', () => {
    it.each(folders)('%s parses against the schema', async folder => {
        const brand = await load(folder)

        expect(() => parseBrand(brand)).not.toThrow()
    })

    it.each(folders)('%s has an id matching its folder name', async folder => {
        const brand = await load(folder)

        expect(brand.id).toBe(folder)
    })

    it('default is Algorand-only and light-only', async () => {
        const brand = await load('default')

        expect(brand.chains).toEqual(['algorand'])
        expect(brand.theme.palette.dark).toBeUndefined()
    })

    it('aurora spans two chains and ships a dark palette', async () => {
        const brand = await load('aurora')

        expect(brand.chains).toHaveLength(2)
        expect(brand.theme.palette.dark).toBeDefined()
    })
})
