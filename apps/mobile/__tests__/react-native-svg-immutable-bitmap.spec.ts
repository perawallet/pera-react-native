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

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// The repo runs no Android unit tests, so this reads the file Gradle compiles.
const source = readFileSync(
    resolve(
        __dirname,
        '../node_modules/react-native-svg/android/src/main/java/com/horcrux/svg/SvgView.java',
    ),
    'utf8',
).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')

const methodBody = (signature: string): string => {
    const start = source.indexOf(signature)
    expect(start, `SvgView.java has no "${signature}"`).not.toBe(-1)

    const open = source.indexOf('{', start)
    let depth = 0
    for (let index = open; index < source.length; index += 1) {
        if (source[index] === '{') depth += 1
        if (source[index] === '}') depth -= 1
        if (depth === 0) return source.slice(open + 1, index).trim()
    }
    return ''
}

describe('react-native-svg SvgView bitmap', () => {
    it('draws only the cached bitmap on the view canvas', () => {
        const drawCalls = source.match(/\bdrawBitmap\([^;]*;/g)
        const assignments = [
            ...source.matchAll(/\bmBitmap\s*=(?!=)\s*([^;]+);/g),
        ].map(([, value]) => value)

        expect(drawCalls).toEqual(['drawBitmap(mBitmap, 0, 0, mPaint);'])
        expect(new Set(assignments)).toEqual(new Set(['drawOutput()', 'null']))
    })

    it('caches an immutable software copy', () => {
        const drawOutput = methodBody('private Bitmap drawOutput()')
        const toImmutable = methodBody(
            'private static Bitmap toImmutableBitmap(Bitmap bitmap)',
        )

        expect(drawOutput).toContain('return null;')
        expect(drawOutput).toMatch(/return toImmutableBitmap\(bitmap\);$/)
        expect(toImmutable).toContain(
            'bitmap.copy(Bitmap.Config.ARGB_8888, false)',
        )
        expect(toImmutable).not.toContain('HARDWARE')
    })

    it('draws the original bitmap when the copy fails', () => {
        const toImmutable = methodBody(
            'private static Bitmap toImmutableBitmap(Bitmap bitmap)',
        )

        expect(toImmutable).toContain('return copy != null ? copy : bitmap;')
        // mCurrentBitmap still points at the argument, and filters read it.
        expect(toImmutable).not.toContain('recycle(')
    })

    it.each([
        'public void invalidate()',
        'protected void onDetachedFromWindow()',
    ])('drops the cached bitmap in %s', signature => {
        const body = methodBody(signature)

        expect(body).toMatch(/mBitmap\.recycle\(\);\s*\}\s*mBitmap = null;/)
    })

    it('draws again once the cached bitmap is dropped', () => {
        const onDraw = methodBody('protected void onDraw(Canvas canvas)')

        expect(onDraw).toMatch(
            /if \(mBitmap == null\) \{\s*mBitmap = drawOutput\(\);\s*\}/,
        )
    })

    it.each(['String toDataURL()', 'String toDataURL(int width, int height)'])(
        'keeps %s on its own mutable bitmap',
        signature => {
            const body = methodBody(signature)

            expect(body).toContain('Bitmap.createBitmap(')
            expect(body).not.toContain('toImmutableBitmap')
        },
    )
})
