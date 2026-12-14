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

// Must evaluate before anything that loads MSW; the entry deep-imports this
// file, so the package barrel's copy of this import does not run.
import '../mswGlobals'

import { useEffect, useState } from 'react'
import { ScrollView, Text, View } from 'react-native'
import * as SplashScreen from 'expo-splash-screen'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PeraWalletProvider } from '@perawallet/wallet-extension-provider'
import { colors, styles } from '../ui/styles'
import { useUpgradeCheck } from './useUpgradeCheck'

const UpgradeCheckContent = () => {
    const { phase, lines, isFinished } = useUpgradeCheck()

    useEffect(() => {
        void SplashScreen.hideAsync()
    }, [])

    return (
        <View style={styles.screen}>
            <Text style={[styles.title, { paddingHorizontal: 16 }]}>
                Upgrade check: {phase} {isFinished ? '(finished)' : '(running)'}
            </Text>
            <ScrollView>
                {lines.map((line, index) => (
                    <Text
                        key={index}
                        style={[
                            styles.muted,
                            {
                                color: colors.text,
                                padding: 4,
                                paddingHorizontal: 16,
                            },
                        ]}
                    >
                        {line}
                    </Text>
                ))}
            </ScrollView>
        </View>
    )
}

export const UpgradeCheckApp = () => {
    const [queryClient] = useState(() => new QueryClient())

    return (
        <PeraWalletProvider>
            <QueryClientProvider client={queryClient}>
                <UpgradeCheckContent />
            </QueryClientProvider>
        </PeraWalletProvider>
    )
}
