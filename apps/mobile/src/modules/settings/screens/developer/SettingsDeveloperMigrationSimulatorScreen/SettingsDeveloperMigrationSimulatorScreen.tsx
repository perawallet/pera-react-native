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

import { Alert } from 'react-native'
import type { LegacyKeyFault } from '@perawallet/wallet-extension-platform'
import {
    PWButton,
    PWCheckbox,
    PWRadioButton,
    PWScrollView,
    PWText,
    PWView,
} from '@components/core'
import { isAndroid, isIOS } from '@utils/platform'
import { LegacyDatabaseCard } from './components/LegacyDatabaseCard'
import { ResultLine } from './components/ResultLine'
import { useStyles } from './styles'
import { useMigrationSimulator } from './useMigrationSimulator'

const KEY_FAULTS: { value: LegacyKeyFault; label: string }[] = [
    { value: 'none', label: 'Key readable' },
    { value: 'missing', label: 'Key missing' },
    { value: 'wrongLength', label: 'Key wrong length' },
    { value: 'locked', label: 'Key locked (needs Face ID enrolled)' },
]

export const SettingsDeveloperMigrationSimulatorScreen = () => {
    const styles = useStyles()
    const {
        plans,
        isLoadingPlans,
        loadError,
        selectedVersions,
        setSelectedVersion,
        includeUnroutable,
        setIncludeUnroutable,
        includeAuthState,
        setIncludeAuthState,
        storeInAppSandbox,
        setStoreInAppSandbox,
        keyFault,
        setKeyFault,
        includeEmptyStoreBeside,
        setIncludeEmptyStoreBeside,
        generatePreSixxAccounts,
        generateOrphanedSecrets,
        lastGenerated,
        results,
        isWorking,
        canSimulate,
        generate,
        reset,
    } = useMigrationSimulator()

    if (isLoadingPlans) {
        return (
            <PWView style={styles.centered}>
                <PWText>Loading…</PWText>
            </PWView>
        )
    }

    if (loadError) {
        return (
            <PWView style={styles.centered}>
                <PWText variant='h4'>Failed to load migration plans</PWText>
                <PWText>{loadError.message}</PWText>
            </PWView>
        )
    }

    const handleGeneratePressed = () => {
        Alert.alert(
            'Generate legacy databases?',
            'Overwrites any existing legacy database on this device with ' +
                'synthetic QA fixtures. Existing legacy data will be replaced ' +
                'and cannot be recovered.',
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Generate',
                    style: 'destructive',
                    onPress: () => {
                        void generate()
                    },
                },
            ],
        )
    }

    const handleGeneratePreSixxPressed = () => {
        Alert.alert(
            'Generate pre-6.x accounts?',
            'Overwrites the legacy pre-6.x accounts blob on this device with ' +
                'synthetic QA data. Existing data will be replaced and cannot ' +
                'be recovered.',
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Generate',
                    style: 'destructive',
                    onPress: () => {
                        void generatePreSixxAccounts()
                    },
                },
            ],
        )
    }

    const handleGenerateOrphanedPressed = () => {
        Alert.alert(
            'Simulate uninstalled Pera 6?',
            'Deletes the legacy store and writes legacy Keychain secrets ' +
                'only, as iOS leaves them after Pera 6 is uninstalled. ' +
                'Existing legacy data will be lost.',
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Generate',
                    style: 'destructive',
                    onPress: () => {
                        void generateOrphanedSecrets()
                    },
                },
            ],
        )
    }

    const handleResetPressed = () => {
        Alert.alert(
            'Reset legacy data?',
            'Wipes every simulated legacy database and clears the migration ' +
                'sentinel. Cannot be undone.',
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Reset',
                    style: 'destructive',
                    onPress: () => {
                        void reset()
                    },
                },
            ],
        )
    }

    return (
        <PWScrollView
            style={styles.container}
            contentContainerStyle={styles.scrollContent}
        >
            <PWText
                variant='body'
                style={styles.intro}
            >
                Pick a legacy schema version for each database, tap Generate,
                then return to the Migration Viewer and tap Migrate to exercise
                the replay.
            </PWText>

            {plans.length === 0 ? (
                <PWText style={styles.intro}>
                    No migration plans reported by the native module. (iOS or an
                    unregistered native module.)
                </PWText>
            ) : (
                plans.map(plan => (
                    <LegacyDatabaseCard
                        key={plan.dbName}
                        plan={plan}
                        selectedVersion={
                            selectedVersions[plan.dbName] ??
                            plan.oldestSupported
                        }
                        onSelectVersion={version =>
                            setSelectedVersion(plan.dbName, version)
                        }
                        lastGenerated={lastGenerated[plan.dbName]}
                        disabled={isWorking}
                    />
                ))
            )}

            <PWView style={styles.qaToggle}>
                <PWCheckbox
                    label={
                        <PWText
                            variant='body'
                            style={styles.qaToggleLabel}
                        >
                            Include unroutable accounts (QA)
                        </PWText>
                    }
                    isChecked={includeUnroutable}
                    onPress={() => setIncludeUnroutable(!includeUnroutable)}
                    isDisabled={isWorking}
                    style={styles.qaToggleRow}
                    boxStyle={styles.qaCheckboxContainer}
                />
                <PWText
                    variant='caption'
                    style={styles.qaToggleHint}
                >
                    Adds a standard account with no key (plus a null-id ledger
                    on iOS) so the migration reports failures and does not
                    complete. Leave off for a clean, fully-routable run.
                </PWText>

                <PWCheckbox
                    label={
                        <PWText
                            variant='body'
                            style={styles.qaToggleLabel}
                        >
                            Include auth — PIN / biometric (QA)
                        </PWText>
                    }
                    isChecked={includeAuthState}
                    onPress={() => setIncludeAuthState(!includeAuthState)}
                    isDisabled={isWorking}
                    style={styles.qaToggleRow}
                    boxStyle={styles.qaCheckboxContainer}
                />
                <PWText
                    variant='caption'
                    style={styles.qaToggleHint}
                >
                    Populates the legacy PIN (123456), biometric flag and
                    lockout, so the migrated app starts locked. Leave off to
                    open the app unlocked.
                </PWText>

                {isIOS() && (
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
                            onPress={() =>
                                setStoreInAppSandbox(!storeInAppSandbox)
                            }
                            isDisabled={isWorking}
                            style={styles.qaToggleRow}
                            boxStyle={styles.qaCheckboxContainer}
                        />
                        <PWText
                            variant='caption'
                            style={styles.qaToggleHint}
                        >
                            Writes the store in the app sandbox, where Pera 6
                            kept it before 6.8.0, instead of the App Group.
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
                                setIncludeEmptyStoreBeside(
                                    !includeEmptyStoreBeside,
                                )
                            }
                            isDisabled={isWorking}
                            style={styles.qaToggleRow}
                            boxStyle={styles.qaCheckboxContainer}
                        />
                        <PWText
                            variant='caption'
                            style={styles.qaToggleHint}
                        >
                            Also writes a store with no rows in the other
                            location, as Pera 6's passkey extension can leave.
                            The import must read the populated one.
                        </PWText>

                        {KEY_FAULTS.map(fault => (
                            <PWRadioButton
                                key={fault.value}
                                title={fault.label}
                                isSelected={keyFault === fault.value}
                                onPress={() => setKeyFault(fault.value)}
                                isDisabled={isWorking}
                                containerStyle={styles.qaToggleRow}
                            />
                        ))}
                        <PWText
                            variant='caption'
                            style={styles.qaToggleHint}
                        >
                            What to do to the first standard account's Keychain
                            key, to check that a read that fails is reported as
                            failed, never as absent.
                        </PWText>
                    </>
                )}
            </PWView>

            <PWView style={styles.actionsRow}>
                <PWView style={styles.actionButton}>
                    <PWButton
                        variant='primary'
                        title={isWorking ? 'Working…' : 'Generate DBs'}
                        onPress={handleGeneratePressed}
                        isDisabled={
                            isWorking || !canSimulate || plans.length === 0
                        }
                    />
                </PWView>
            </PWView>
            {canSimulate && isAndroid() && (
                <PWView style={styles.actionsRow}>
                    <PWView style={styles.actionButton}>
                        <PWButton
                            variant='primary'
                            title={isWorking ? 'Working…' : 'Generate pre-6.x'}
                            onPress={handleGeneratePreSixxPressed}
                            isDisabled={isWorking}
                        />
                    </PWView>
                </PWView>
            )}
            {canSimulate && isIOS() && (
                <PWView style={styles.actionsRow}>
                    <PWView style={styles.actionButton}>
                        <PWButton
                            variant='primary'
                            title={
                                isWorking
                                    ? 'Working…'
                                    : 'Generate orphaned Keychain'
                            }
                            onPress={handleGenerateOrphanedPressed}
                            isDisabled={isWorking}
                        />
                    </PWView>
                </PWView>
            )}
            <PWView style={styles.actionsRow}>
                <PWView style={styles.actionButton}>
                    <PWButton
                        variant='secondary'
                        title='Reset'
                        onPress={handleResetPressed}
                        isDisabled={isWorking}
                    />
                </PWView>
            </PWView>

            {results.length > 0 && (
                <PWView style={styles.resultPanel}>
                    <PWText
                        variant='h4'
                        style={styles.resultTitle}
                    >
                        Result
                    </PWText>
                    {results.map(row => (
                        <ResultLine
                            key={row.dbName}
                            row={row}
                        />
                    ))}
                </PWView>
            )}
        </PWScrollView>
    )
}
