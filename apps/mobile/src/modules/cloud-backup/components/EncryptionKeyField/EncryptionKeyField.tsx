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

import { PWText, PWView } from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import { useStyles } from './styles'

export type EncryptionKeyFieldProps = {
    encryptionKey: string
}

/** Labelled, truncating encryption-key row. */
export const EncryptionKeyField = ({
    encryptionKey,
}: EncryptionKeyFieldProps) => {
    const { t } = useLanguage()
    const styles = useStyles()

    return (
        <PWView style={styles.section}>
            <PWText
                variant='body'
                style={styles.label}
            >
                {t('cloud_backup.encryption_key_label')}
            </PWText>
            <PWView
                style={styles.keyField}
                testID='cloud_backup_encryption_key_field'
            >
                <PWText
                    variant='bodyLarge'
                    style={styles.keyText}
                    truncate
                >
                    {encryptionKey}
                </PWText>
            </PWView>
        </PWView>
    )
}
