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

import { describe, it, expect } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useStyles } from '../styles'

// DM Sans hhea ascent (0.992) plus descent (0.310); a shorter line box clips glyph tops or bottoms.
const DM_SANS_LINE_HEIGHT_EM = 1.302

// Pixel sizes of xs...3xl under the app theme; the test mock theme's spacing differs and has no 5xl.
const ICON_PIXEL_SIZES = [12, 16, 24, 36, 48, 72, 96]

describe('AssetIcon styles', () => {
    describe('initialsText', () => {
        it.each(ICON_PIXEL_SIZES)(
            'has a line box that holds the whole font at %ipx',
            resolvedSize => {
                const { result } = renderHook(() =>
                    useStyles({ resolvedSize, shape: 'circle' }),
                )

                const { fontSize, lineHeight } = result.current.initialsText

                expect(lineHeight).toBeGreaterThanOrEqual(
                    fontSize * DM_SANS_LINE_HEIGHT_EM,
                )
            },
        )

        it.each(ICON_PIXEL_SIZES)(
            'has a line box that stays inside the border at %ipx',
            resolvedSize => {
                const { result } = renderHook(() =>
                    useStyles({ resolvedSize, shape: 'circle' }),
                )

                expect(
                    result.current.initialsText.lineHeight,
                ).toBeLessThanOrEqual(resolvedSize - 2)
            },
        )
    })
})
