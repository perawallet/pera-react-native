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

import { mnemonicIndexToWord } from '@perawallet/wallet-core-kms'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { UIListRow, UIText } from '@components/core'

export type PhraseGridProps = {
    /**
     * Wordlist indices, not words: each word is resolved at render so the
     * full phrase is never held as a `string[]`. See `mnemonicIndexToWord`.
     */
    wordIndices: Nullable<Uint16Array>
}

export const PhraseGrid = ({ wordIndices }: PhraseGridProps) => (
    <>
        {Array.from(wordIndices ?? [], (wordIndex, position) => (
            <UIListRow
                key={`${position}-${wordIndex}`}
                leading={
                    <UIText color='textSecondary'>
                        {String(position + 1)}
                    </UIText>
                }
                title={mnemonicIndexToWord(wordIndex)}
                testID={`phrase-word-${position + 1}`}
            />
        ))}
    </>
)
