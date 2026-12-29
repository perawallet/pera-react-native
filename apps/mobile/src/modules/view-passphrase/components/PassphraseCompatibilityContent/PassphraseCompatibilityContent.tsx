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

import { Fragment } from 'react'
import { PWSheetLayout, PWText, PWView } from '@components/core'
import { DerivationPathInfo } from '@components/DerivationPathInfo'
import { useLanguage } from '@hooks/useLanguage'
import type { PassphraseCompatibilityNote } from '@modules/backup'
import { SheetHeader } from '@modules/bottom-sheet'
import { useStyles } from './styles'

export type PassphraseCompatibilityContentProps = {
    notes: readonly PassphraseCompatibilityNote[]
}

export const PassphraseCompatibilityContent = ({
    notes,
}: PassphraseCompatibilityContentProps) => {
    const { t } = useLanguage()
    const styles = useStyles()

    return (
        <PWSheetLayout
            header={
                // A node, because `SheetHeader` clips a string title to one line.
                <SheetHeader
                    title={
                        <PWText
                            variant='h4'
                            style={styles.title}
                        >
                            {t('view_passphrase.compatibility.title')}
                        </PWText>
                    }
                />
            }
        >
            <PWView style={styles.body}>
                {notes.map(({ textKey, derivationPath }) => (
                    <Fragment key={textKey}>
                        <PWText>{t(textKey)}</PWText>
                        {derivationPath && (
                            <DerivationPathInfo
                                path={derivationPath.path}
                                helpKey={derivationPath.helpKey}
                            />
                        )}
                    </Fragment>
                ))}
                <PWText>{t('view_passphrase.compatibility.warning')}</PWText>
            </PWView>
        </PWSheetLayout>
    )
}
