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

import type {
    LegacyKeystoreFault,
    LegacyPreSixxBlobFault,
} from '@perawallet/wallet-extension-platform'
import { PWCheckbox, PWRadioButton, PWText } from '@components/core'
import { useStyles } from '../styles'

const KEYSTORE_FAULTS: { value: LegacyKeystoreFault; label: string }[] = [
    { value: 'none', label: 'Keystore key readable' },
    { value: 'missing', label: 'Keystore key missing' },
    { value: 'invalidated', label: 'Keystore key replaced (invalidated)' },
]

const BLOB_FAULTS: { value: LegacyPreSixxBlobFault; label: string }[] = [
    { value: 'none', label: 'Blob readable' },
    { value: 'corrupt', label: 'Blob corrupt' },
    { value: 'partlyParseable', label: 'Blob partly parseable' },
]

type AndroidFixtureOptionsProps = {
    isDisabled: boolean
    keystoreFault: LegacyKeystoreFault
    onKeystoreFaultChange: (value: LegacyKeystoreFault) => void
    corruptAccountsDatabase: boolean
    onCorruptAccountsDatabaseChange: (value: boolean) => void
    preSixxBlobFault: LegacyPreSixxBlobFault
    onPreSixxBlobFaultChange: (value: LegacyPreSixxBlobFault) => void
}

export const AndroidFixtureOptions = ({
    isDisabled,
    keystoreFault,
    onKeystoreFaultChange,
    corruptAccountsDatabase,
    onCorruptAccountsDatabaseChange,
    preSixxBlobFault,
    onPreSixxBlobFaultChange,
}: AndroidFixtureOptionsProps) => {
    const styles = useStyles()
    return (
        <>
            {KEYSTORE_FAULTS.map(fault => (
                <PWRadioButton
                    key={fault.value}
                    title={fault.label}
                    isSelected={keystoreFault === fault.value}
                    onPress={() => onKeystoreFaultChange(fault.value)}
                    isDisabled={isDisabled}
                    containerStyle={styles.qaToggleRow}
                />
            ))}
            <PWText
                variant='caption'
                style={styles.qaToggleHint}
            >
                What to do to the AES Keystore key after the address_database
                rows are encrypted under it, to check that every encrypted key
                then reads as failed, never as absent.
            </PWText>

            <PWCheckbox
                label={
                    <PWText
                        variant='body'
                        style={styles.qaToggleLabel}
                    >
                        Corrupt address_database (QA)
                    </PWText>
                }
                isChecked={corruptAccountsDatabase}
                onPress={() =>
                    onCorruptAccountsDatabaseChange(!corruptAccountsDatabase)
                }
                isDisabled={isDisabled}
                style={styles.qaToggleRow}
                boxStyle={styles.qaCheckboxContainer}
            />
            <PWText
                variant='caption'
                style={styles.qaToggleHint}
            >
                Zeroes the SQLite header of address_database, so it can no
                longer be opened. The import must refuse to finish and the file
                must stay on disk.
            </PWText>

            {BLOB_FAULTS.map(fault => (
                <PWRadioButton
                    key={fault.value}
                    title={fault.label}
                    isSelected={preSixxBlobFault === fault.value}
                    onPress={() => onPreSixxBlobFaultChange(fault.value)}
                    isDisabled={isDisabled}
                    containerStyle={styles.qaToggleRow}
                />
            ))}
            <PWText
                variant='caption'
                style={styles.qaToggleHint}
            >
                Applies to Generate pre-6.x: a blob that does not parse, or one
                with three entries that do not, to check that what was lost is
                reported.
            </PWText>
        </>
    )
}
