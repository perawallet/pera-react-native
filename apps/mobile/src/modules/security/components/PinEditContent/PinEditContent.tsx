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

import { PWIcon, PWToolbar, PWView } from '@components/core'
import { useBottomSheetResult } from '@modules/bottom-sheet'
import { useLanguage } from '@hooks/useLanguage'
import { Pressable } from 'react-native'
import { PinEditView, type PinEntryMode } from '../PinEditView'
import type { PinConfirmedResult } from '../PinEditView/usePinEditView'
import { useStyles } from './styles'

export type PinEditContentProps = {
    mode: PinEntryMode
    testID?: string
    onPinConfirmed?: (pin: string) => Promise<PinConfirmedResult>
    /**
     * Overrides the `setup` step's title, not the toolbar's. Ignored in the
     * verify modes.
     */
    title?: string
    /** Overrides the `confirm` step's title. */
    confirmTitle?: string
}

/**
 * Bottom-sheet wrapper around `PinEditView`. Adds a close affordance in
 * the top-left and wires success to `resolve(true)` / close to
 * `dismiss()`. For inline navigation usage (where the screen header
 * already provides back/close), render `PinEditView` directly.
 */
export const PinEditContent = ({
    mode,
    testID,
    onPinConfirmed,
    title,
    confirmTitle,
}: PinEditContentProps) => {
    const { t } = useLanguage()
    const styles = useStyles()
    const { resolve, dismiss } = useBottomSheetResult<boolean>()

    return (
        <PWView
            style={styles.container}
            testID={testID}
        >
            <PWToolbar
                left={
                    <Pressable
                        testID='close-button'
                        onPress={dismiss}
                        accessibilityRole='button'
                        accessibilityLabel={t('common.close.label')}
                    >
                        <PWIcon name='cross' />
                    </Pressable>
                }
                paddingStyle='normal'
                style={styles.toolbar}
            />
            <PinEditView
                mode={mode}
                onSuccess={() => resolve(true)}
                onPinConfirmed={onPinConfirmed}
                title={title}
                confirmTitle={confirmTitle}
            />
        </PWView>
    )
}
