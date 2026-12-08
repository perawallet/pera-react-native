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

import { describe, test, expect, vi } from 'vitest'
import { fireEvent, render, screen } from '@test-utils/render'
import { PassphraseInputGrid } from '../PassphraseInputGrid'

const renderGrid = (wordCount: number) => {
    const handlers = {
        onChangeWord: vi.fn(),
        onFocusWord: vi.fn(),
        onSubmitWord: vi.fn(),
    }
    render(
        <PassphraseInputGrid
            words={Array.from({ length: wordCount }, () => '')}
            focused={0}
            refCallbacks={Array.from({ length: wordCount }, () => vi.fn())}
            testIDPrefix='restore'
            {...handlers}
        />,
    )
    return handlers
}

describe('PassphraseInputGrid', () => {
    test('renders one numbered input per word, an odd count included', () => {
        renderGrid(25)

        for (let index = 0; index < 25; index++) {
            expect(
                screen.getByTestId(`restore_word_input_${index}`),
            ).toBeTruthy()
        }
        expect(screen.getByText('25')).toBeTruthy()
        expect(screen.queryByTestId('restore_word_input_25')).toBeNull()
    })

    test('reports a word typed into the second column with its phrase position', () => {
        const { onChangeWord } = renderGrid(24)

        fireEvent.change(screen.getByTestId('restore_word_input_13'), {
            target: { value: 'abandon' },
        })

        expect(onChangeWord).toHaveBeenCalledWith('abandon', 13)
    })

    test('reports focus with the input position', () => {
        const { onFocusWord } = renderGrid(12)

        fireEvent.focus(screen.getByTestId('restore_word_input_7'))

        expect(onFocusWord).toHaveBeenCalledWith(7)
    })
})
