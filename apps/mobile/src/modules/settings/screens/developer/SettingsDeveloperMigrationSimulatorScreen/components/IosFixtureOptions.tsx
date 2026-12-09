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

import type { LegacyKeyFault } from '@perawallet/wallet-extension-platform'
import { PWCheckbox, PWRadioButton, PWText } from '@components/core'
import { useStyles } from '../styles'

const KEY_FAULTS: { value: LegacyKeyFault; label: string }[] = [
    { value: 'none', label: 'Key readable' },
    { value: 'missing', label: 'Key missing' },
    { value: 'wrongLength', label: 'Key wrong length' },
    { value: 'locked', label: 'Key locked (needs Face ID enrolled)' },
]

type IosFixtureOptionsProps = {
    isDisabled: boolean
    storeInAppSandbox: boolean
    onStoreInAppSandboxChange: (value: boolean) => void
    includeEmptyStoreBeside: boolean
    onIncludeEmptyStoreBesideChange: (value: boolean) => void
    keyFault: LegacyKeyFault
    onKeyFaultChange: (value: LegacyKeyFault) => void
}

export const IosFixtureOptions = ({
    isDisabled,
    storeInAppSandbox,
    onStoreInAppSandboxChange,
    includeEmptyStoreBeside,
    onIncludeEmptyStoreBesideChange,
    keyFault,
    onKeyFaultChange,
}: IosFixtureOptionsProps) => {
    const styles = useStyles()
    return (
        <>
            <PWCheckbox
                label={
                    <PWText
                        variant='body'
                        style={styles.qaToggleLabel}
                    >
                        Old store location — pre-6.8 (QA)
                    </PWText>
                }
                isChecked={storeInAppSandbox}
                onPress={() => onStoreInAppSandboxChange(!storeInAppSandbox)}
                isDisabled={isDisabled}
                style={styles.qaToggleRow}
                boxStyle={styles.qaCheckboxContainer}
            />
            <PWText
                variant='caption'
                style={styles.qaToggleHint}
            >
                Writes the store in the app sandbox, where Pera 6 kept it before
                6.8.0, instead of the App Group.
            </PWText>

            <PWCheckbox
                label={
                    <PWText
                        variant='body'
                        style={styles.qaToggleLabel}
                    >
                        Empty store beside it (QA)
                    </PWText>
                }
                isChecked={includeEmptyStoreBeside}
                onPress={() =>
                    onIncludeEmptyStoreBesideChange(!includeEmptyStoreBeside)
                }
                isDisabled={isDisabled}
                style={styles.qaToggleRow}
                boxStyle={styles.qaCheckboxContainer}
            />
            <PWText
                variant='caption'
                style={styles.qaToggleHint}
            >
                Also writes a store with no rows in the other location, as the
                Pera 6 passkey extension can leave. The import must read the
                populated one.
            </PWText>

            {KEY_FAULTS.map(fault => (
                <PWRadioButton
                    key={fault.value}
                    title={fault.label}
                    isSelected={keyFault === fault.value}
                    onPress={() => onKeyFaultChange(fault.value)}
                    isDisabled={isDisabled}
                    containerStyle={styles.qaToggleRow}
                />
            ))}
            <PWText
                variant='caption'
                style={styles.qaToggleHint}
            >
                What to do to the Keychain key of the first standard account, to
                check that a read that fails is reported as failed, never as
                absent.
            </PWText>
        </>
    )
}
