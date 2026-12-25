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

import React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { ThemeProvider } from '@rneui/themed'
import { darkColorTokens } from '@theme/tokens/dark'
import { lightColorTokens } from '@theme/tokens/light'
import { getTheme } from '@theme/theme'
import { useStyles } from '../styles'

vi.unmock('@rneui/themed')

describe('PWDivider', () => {
    it.each([
        ['light', lightColorTokens.divider],
        ['dark', darkColorTokens.divider],
    ] as const)('draws the %s theme divider colour', (mode, expected) => {
        const { result } = renderHook(() => useStyles({}), {
            wrapper: ({ children }) => (
                <ThemeProvider theme={getTheme(mode)}>{children}</ThemeProvider>
            ),
        })

        expect(result.current.divider.backgroundColor).toBe(expected)
    })

    it('keeps a colour the caller chose', () => {
        const { result } = renderHook(() => useStyles({ color: 'red' }), {
            wrapper: ({ children }) => (
                <ThemeProvider theme={getTheme('dark')}>
                    {children}
                </ThemeProvider>
            ),
        })

        expect(result.current.divider.backgroundColor).toBe('red')
    })
})
