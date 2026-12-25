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
import {
    PWButton,
    PWHeader,
    PWScrollView,
    PWText,
    PWView,
} from '@components/core'
import { LoadingView } from '@components/LoadingView'
import { useBottomSheetResult } from '@modules/bottom-sheet'
import { useLanguage } from '@hooks/useLanguage'
import { usePreventScreenCapture } from '@hooks/usePreventScreenCapture'
import { usePassphraseReach } from '@modules/backup'
import { PassphraseCompatibilityRow } from '../PassphraseCompatibilityRow'
import { PassphraseReachList } from '../PassphraseReachList'
import { useViewPassphraseContent } from './useViewPassphraseContent'
import { useStyles } from './styles'

const SCREEN_CAPTURE_TAG = 'view-passphrase'

/** `restore`: the passphrase can't be read here and the user chose to restore it. */
export type ViewPassphraseContentResult = 'restore'

export type ViewPassphraseContentProps = {
    address: string
    accountId?: string
    testID?: string
}

export const ViewPassphraseContent = ({
    address,
    accountId,
    testID = 'view_passphrase_bottom_sheet',
}: ViewPassphraseContentProps) => {
    const { t } = useLanguage()
    const styles = useStyles()
    const { resolve, dismiss } =
        useBottomSheetResult<ViewPassphraseContentResult>()
    const { wordIndices, isLoading, error, isEntropyMissing } =
        useViewPassphraseContent({
            address,
            accountId,
        })
    const { isMultiNetwork, linkedAddresses, compatibilityKeys } =
        usePassphraseReach({
            address,
            accountId,
            wordCount: wordIndices?.length,
        })
    const hasWords = !isLoading && !error && (wordIndices?.length ?? 0) > 0

    usePreventScreenCapture(SCREEN_CAPTURE_TAG, true)

    return (
        <PWView style={styles.container}>
            <PWHeader
                leftIcon='cross'
                onLeftPress={dismiss}
                leftLabel={t('common.close.label')}
            />
            {/* 25 words overflow the fixed-height sheet on the extension's
                short viewport, so the body has to scroll. */}
            <PWScrollView
                inBottomSheet
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.body}
                testID={testID}
            >
                <PWText
                    variant='h3'
                    style={styles.title}
                >
                    {t('view_passphrase.screen.title')}
                </PWText>
                <PWText
                    variant='body'
                    style={styles.description}
                >
                    {t('view_passphrase.screen.body')}
                </PWText>

                {isLoading && (
                    <PWView style={styles.loading}>
                        <LoadingView
                            variant='circle'
                            size='sm'
                        />
                    </PWView>
                )}

                {isEntropyMissing && !isLoading && (
                    <PWView style={styles.errorBox}>
                        <PWText variant='h4'>
                            {t('restore_passphrase.unreadable_title')}
                        </PWText>
                        <PWText style={styles.errorBody}>
                            {t('restore_passphrase.unreadable_body')}
                        </PWText>
                        <PWButton
                            testID={`${testID}_restore`}
                            variant='secondary'
                            title={t('restore_passphrase.start_action')}
                            onPress={() => resolve('restore')}
                        />
                    </PWView>
                )}

                {!!error && !isEntropyMissing && !isLoading && (
                    <PWView style={styles.errorBox}>
                        <PWText variant='h4'>
                            {t('view_passphrase.screen.error_title')}
                        </PWText>
                        <PWText style={styles.errorBody}>
                            {t('view_passphrase.screen.error_body')}
                        </PWText>
                    </PWView>
                )}

                {!isLoading &&
                    !error &&
                    wordIndices &&
                    wordIndices.length > 0 && (
                        <PWView
                            style={styles.grid}
                            testID={`${testID}_grid`}
                        >
                            {[0, 1].map(columnIndex => {
                                const half = Math.ceil(wordIndices.length / 2)
                                const start = columnIndex * half
                                const columnIndices = Array.from(
                                    wordIndices.slice(start, start + half),
                                )
                                return (
                                    <PWView
                                        key={columnIndex}
                                        style={styles.column}
                                    >
                                        {columnIndices.map((wordIndex, i) => {
                                            const number = start + i + 1
                                            return (
                                                <PWView
                                                    key={`${number}-${wordIndex}`}
                                                    style={styles.wordCell}
                                                >
                                                    <PWText
                                                        style={styles.wordIndex}
                                                    >
                                                        {String(number)}
                                                    </PWText>
                                                    <PWText
                                                        style={styles.wordText}
                                                        testID={`${testID}_word_${number}`}
                                                    >
                                                        {mnemonicIndexToWord(
                                                            wordIndex,
                                                        )}
                                                    </PWText>
                                                </PWView>
                                            )
                                        })}
                                    </PWView>
                                )
                            })}
                        </PWView>
                    )}

                {hasWords && isMultiNetwork && (
                    <>
                        <PassphraseReachList
                            linkedAddresses={linkedAddresses}
                        />
                        <PassphraseCompatibilityRow
                            compatibilityKeys={compatibilityKeys}
                        />
                    </>
                )}
            </PWScrollView>
        </PWView>
    )
}
