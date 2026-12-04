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

import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyOverride, collectOverrides } from '../brand-overrides'

const APP_ROOT = path.resolve(__dirname, '..')
const SRC = path.join(APP_ROOT, 'src')
const BRANDS = path.join(APP_ROOT, 'brands')
const HOME = 'modules/home/screens/HomeScreen'

describe('collectOverrides', () => {
    let root: string

    const write = (file: string, content: string) => {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
        writeFileSync(path.join(root, file), content)
    }
    const overrideOf = (rel: string, content: string) =>
        write(`brand/ui-overrides/${rel}`, content)
    const collect = () =>
        collectOverrides(path.join(root, 'brand'), path.join(root, 'src'))

    beforeEach(() => {
        root = mkdtempSync(path.join(tmpdir(), 'brand-overrides-'))
        write('src/modules/x/Card/Card.tsx', 'export const Card = 1\n')
        write('src/modules/x/Card/useCard.ts', 'export const useCard = 1\n')
        write('src/modules/security/Pin/Pin.tsx', 'export const Pin = 1\n')
    })

    afterEach(() => rmSync(root, { recursive: true, force: true }))

    it('is empty for a brand without overrides', () => {
        mkdirSync(path.join(root, 'brand'))

        expect(collect().size).toBe(0)
    })

    it('maps the shared file to the override at the same path', () => {
        overrideOf('modules/x/Card/Card.tsx', 'export const Card = 2\n')

        expect([...collect()]).toEqual([
            [
                path.join(root, 'src/modules/x/Card/Card.tsx'),
                path.join(root, 'brand/ui-overrides/modules/x/Card/Card.tsx'),
            ],
        ])
    })

    it('refuses to override a hook', () => {
        overrideOf('modules/x/Card/useCard.ts', 'export const useCard = 2\n')

        expect(collect).toThrow(/only components .* and styles\.ts/)
    })

    it('refuses to override shared-only code', () => {
        overrideOf('modules/security/Pin/Pin.tsx', 'export const Pin = 2\n')

        expect(collect).toThrow(/cannot be overridden/)
    })

    it('names the missing original when one was moved or renamed', () => {
        overrideOf('modules/x/Gone/Gone.tsx', 'export const Gone = 1\n')

        expect(collect).toThrow(/no src\/modules\/x\/Gone\/Gone\.tsx/)
    })

    it('refuses an override whose exports differ from the original', () => {
        overrideOf('modules/x/Card/Card.tsx', 'export const Tile = 1\n')

        expect(collect).toThrow(/exports Tile but .* exports Card/)
    })

    it.each(readdirSync(BRANDS))(
        'accepts every override the %s brand ships',
        brand => {
            expect(() =>
                collectOverrides(path.join(BRANDS, brand), SRC),
            ).not.toThrow()
        },
    )
})

describe('applyOverride', () => {
    const homeFile = path.join(SRC, HOME, 'HomeScreen.tsx')
    const resolved = { type: 'sourceFile', filePath: homeFile }
    const aurora = collectOverrides(path.join(BRANDS, 'aurora'), SRC)

    it("swaps a shared file for the brand's override", () => {
        expect(applyOverride(aurora, './HomeScreen', resolved)).toEqual({
            type: 'sourceFile',
            filePath: path.join(
                BRANDS,
                'aurora/ui-overrides',
                HOME,
                'HomeScreen.tsx',
            ),
        })
    })

    it('keeps the shared file behind @base, so an override can wrap it', () => {
        expect(
            applyOverride(aurora, `@base/${HOME}/HomeScreen`, resolved),
        ).toBe(resolved)
    })

    it('leaves a file the brand does not override alone', () => {
        expect(applyOverride(new Map(), './HomeScreen', resolved)).toBe(
            resolved,
        )
    })
})
