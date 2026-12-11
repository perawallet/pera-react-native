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

import { PWView, type PWInputRef } from '@components/core'
import type { Nullable } from '@perawallet/wallet-core-shared'

import { PassphraseColumn } from './PassphraseColumn'
import { useStyles } from './styles'

const COLUMN_COUNT = 2

export type PassphraseInputGridProps = {
    words: string[]
    focused: Nullable<number>
    refCallbacks: ((ref: Nullable<PWInputRef>) => void)[]
    onChangeWord: (value: string, index: number) => void
    onFocusWord: (index: number) => void
    onSubmitWord: (index: number) => void
    /** Each input's testID is `${testIDPrefix}_word_input_${index}`. */
    testIDPrefix: string
}

/** The numbered two-column word inputs for typing a recovery phrase. */
export const PassphraseInputGrid = ({
    words,
    focused,
    refCallbacks,
    onChangeWord,
    onFocusWord,
    onSubmitWord,
    testIDPrefix,
}: PassphraseInputGridProps) => {
    const styles = useStyles()
    const wordsPerColumn = Math.ceil(words.length / COLUMN_COUNT)

    return (
        <PWView style={styles.wordContainer}>
            {Array.from({ length: COLUMN_COUNT }, (_, column) => {
                const startIndex = wordsPerColumn * column
                return (
                    <PassphraseColumn
                        key={startIndex}
                        words={words.slice(
                            startIndex,
                            startIndex + wordsPerColumn,
                        )}
                        startIndex={startIndex}
                        lastIndex={words.length - 1}
                        focused={focused}
                        onChangeWord={onChangeWord}
                        onFocusWord={onFocusWord}
                        onSubmitWord={onSubmitWord}
                        refCallbacks={refCallbacks}
                        testIDPrefix={testIDPrefix}
                    />
                )
            })}
        </PWView>
    )
}
