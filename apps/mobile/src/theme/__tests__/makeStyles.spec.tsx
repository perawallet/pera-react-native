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

import { describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { makeStyles } from '@rneui/themed'

vi.unmock('@rneui/themed')
vi.unmock('@rneui/base')

describe('makeStyles', () => {
    const render = (initialProps: { size: number; tint?: string }) => {
        const factory = vi.fn((_theme, { size }: { size: number }) => ({
            box: { width: size },
        }))
        const useStyles = makeStyles(factory)
        const hook = renderHook(props => useStyles({ ...props }), {
            initialProps,
        })
        return { factory, ...hook }
    }

    it('keeps the styles while an inline props object holds the same values', () => {
        const { factory, result, rerender } = render({ size: 10 })
        const first = result.current

        rerender({ size: 10 })

        expect(result.current).toBe(first)
        expect(factory).toHaveBeenCalledTimes(1)
    })

    it('rebuilds the styles when a value changes or a prop appears', () => {
        const { factory, result, rerender } = render({ size: 10 })

        rerender({ size: 12 })
        expect(result.current.box).toMatchObject({ width: 12 })

        rerender({ size: 12, tint: 'red' })
        expect(factory).toHaveBeenCalledTimes(3)
    })
})
