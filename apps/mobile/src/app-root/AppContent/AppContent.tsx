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

import React from 'react'
import { ThemeProvider } from '@rneui/themed'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { useAppIntegrityBootstrap } from '@perawallet/wallet-core-app-integrity'
import { FullScreenLoadingView } from '@components/FullScreenLoadingView'
import { RootComponent } from '@components/RootComponent'
import { useAppTheme } from '@hooks/useAppTheme'
import { useCrashReporterBinding } from '@hooks/useCrashReporterBinding'
import { useIsDarkMode } from '@hooks/useIsDarkMode'
import { useOrientationPolicy } from '@hooks/useOrientationPolicy'
import { useSystemBarsAppearance } from '@hooks/useSystemBarsAppearance'
import { useLanguage } from '@hooks/useLanguage'
import { AppProviders } from '../../providers/AppProviders'
import { usePasskeyAutofillLifecycle } from '../../bootstrap/passkey-autofill'
import { useAppBootstrap } from '../../useAppBootstrap'
import { LaunchErrorScreen } from '../LaunchErrorScreen'

// Process-wide setup (Decimal config, network status, splash hold, sheet
// registry) runs before this tree mounts: see bootstrap/preReact.ts.
export const AppContent = () => {
    const { t } = useLanguage()
    const isDarkMode = useIsDarkMode()
    const theme = useAppTheme()

    const {
        bootstrapped,
        persister,
        fcmToken,
        initError,
        isUpdatingData,
        retryBootstrap,
        keepWaiting,
    } = useAppBootstrap()

    useSystemBarsAppearance(isDarkMode)
    useOrientationPolicy()
    usePasskeyAutofillLifecycle()
    useAppIntegrityBootstrap()
    useCrashReporterBinding()

    if (initError) {
        return (
            <ThemeProvider theme={theme}>
                <SafeAreaProvider>
                    <GestureHandlerRootView>
                        <LaunchErrorScreen
                            initError={initError}
                            onRetry={retryBootstrap}
                            onKeepWaiting={keepWaiting}
                        />
                    </GestureHandlerRootView>
                </SafeAreaProvider>
            </ThemeProvider>
        )
    }

    return (
        <ThemeProvider theme={theme}>
            <SafeAreaProvider>
                {!bootstrapped && (
                    <FullScreenLoadingView
                        message={
                            isUpdatingData ? t('app.updating_data') : undefined
                        }
                    />
                )}
                {bootstrapped && persister && (
                    // The running app's only GestureHandlerRootView: gesture handlers
                    // and bottom-sheet portals must all render beneath it.
                    <GestureHandlerRootView>
                        <AppProviders persister={persister}>
                            <RootComponent fcmToken={fcmToken} />
                        </AppProviders>
                    </GestureHandlerRootView>
                )}
            </SafeAreaProvider>
        </ThemeProvider>
    )
}
