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
import {
    PWButton,
    PWScreen,
    PWScrollView,
    PWText,
    PWView,
} from '@components/core'
import { useSettingsDeveloperKeystoreDiagnosticsScreen } from './useSettingsDeveloperKeystoreDiagnosticsScreen'
import { useStyles } from './styles'

export const SettingsDeveloperKeystoreDiagnosticsScreen = () => {
    const styles = useStyles()
    const { isRunning, report, summary, run, copy, share } =
        useSettingsDeveloperKeystoreDiagnosticsScreen()

    return (
        <PWScreen testID='keystore_diagnostics_screen'>
            <PWScrollView contentContainerStyle={styles.container}>
                <PWText variant='caption'>
                    Checks that the keys, seed and recovery-phrase record of
                    every account can be found and opened. The report holds ids,
                    addresses and record types only — never keys or phrases.
                    Nothing is changed. You may be asked for Face ID.
                </PWText>
                <PWButton
                    variant='primary'
                    title={report ? 'Run again' : 'Run diagnostics'}
                    isLoading={isRunning}
                    onPress={run}
                    testID='keystore_diagnostics_run'
                />
                {report !== null && (
                    <>
                        <PWView style={styles.actions}>
                            <PWButton
                                variant='secondary'
                                title='Share report'
                                onPress={share}
                                style={styles.action}
                                testID='keystore_diagnostics_share'
                            />
                            <PWButton
                                variant='secondary'
                                title='Copy report'
                                onPress={copy}
                                style={styles.action}
                                testID='keystore_diagnostics_copy'
                            />
                        </PWView>
                        {summary.map(line => (
                            <PWText key={line}>{line}</PWText>
                        ))}
                        <PWText
                            variant='caption'
                            selectable
                            testID='keystore_diagnostics_report'
                        >
                            {report}
                        </PWText>
                    </>
                )}
            </PWScrollView>
        </PWScreen>
    )
}
