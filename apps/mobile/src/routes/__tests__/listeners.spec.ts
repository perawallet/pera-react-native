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

// @vitest-environment node

import { globSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { ParamListBase, RouteProp } from '@react-navigation/native'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SCREEN_NAMES } from '@perawallet/wallet-core-device'
import {
    reportCurrentScreen,
    resetPreviousScreenForTesting,
    screenListeners,
} from '../listeners'

const logEvent = vi.hoisted(() => vi.fn())

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({ analytics: { logEvent } }),
}))

// Route stacks expose their registration only while mounted. Read their
// literal JSX names and descriptors without rendering the entire app shell.
const sourceDirectory = fileURLToPath(new URL('../../', import.meta.url))
const registeredRouteNames = new Set(
    globSync(['routes/*.tsx', 'modules/**/*.tsx'], { cwd: sourceDirectory })
        .filter(file => !file.includes('__'))
        .flatMap(file => {
            const source = readFileSync(join(sourceDirectory, file), 'utf8')
            const jsxNames = source.matchAll(
                /<[\w.]+\.Screen\b[^>]*?\bname\s*=\s*['"](\w+)['"]/g,
            )
            const descriptorNames = /routes?\//.test(file)
                ? source.matchAll(/\bname\s*:\s*['"](\w+)['"]/g)
                : []
            return [...jsxNames, ...descriptorNames].map(match => match[1]!)
        }),
)

const UNREPORTED_ROUTES = new Set([
    // Navigators: the screen inside is reported.
    'AddAccount',
    'BackupWallet',
    'CardOnboarding',
    'Contacts',
    'Home',
    'Messages',
    'Multisig',
    'NodeSettings',
    'Onboarding',
    'PeraCard',
    'RekeyToLedger',
    'RekeyToQuantum',
    'RekeyToShared',
    'RekeyToStandard',
    'RescanRekeyed',
    'Search',
    'Settings',
    'TabBar',
    'UndoRekey',
    'WalletConnectSettings',
    // Sheets: each flow has its own events, and closing one refocuses nothing.
    'AccountSelection',
    'ArbitraryDataSigning',
    'ArbitraryDataSigningDetails',
    'Arc60Signing',
    'Arc60SigningDetails',
    'AssetInboxSendSummary',
    'AssetSelection',
    'BidaliAccountSelection',
    'BidaliIntro',
    'BidaliWebView',
    'ChainSelection',
    'ConfirmTransaction',
    'ExpressSend',
    'GroupDetail',
    'InputAmount',
    'InsufficientBalance',
    'MessageSigning',
    'QRView',
    'SelectDestination',
    'SingleTransaction',
    'TransactionList',
    'TransactionProcessing',
    'TransactionSuccess',
    // Tabs inside a reported screen.
    'CardDetails',
    'Holdings',
    'Inbox',
    'Markets',
    'MerchantInfo',
    'Notifications',
    'Overview',
    'TransactionInfo',
    // Developer screens.
    'AppIntegrity',
    'DebugTools',
    'DeveloperSettings',
    'DeveloperSettingsHome',
    'FeatureFlags',
    'Gallery',
    'GalleryCategory',
    'GalleryPreview',
    'KeystoreDiagnostics',
    'KeystoreMigrations',
    'ManageCache',
    'MigrationSimulator',
    'MigrationViewer',
])

const focus = (name: string) =>
    screenListeners({
        route: { name, key: `${name}-key` } as RouteProp<ParamListBase>,
    }).focus()

describe('screenListeners', () => {
    beforeEach(() => {
        logEvent.mockClear()
        resetPreviousScreenForTesting()
    })

    it('reports a screen and the one before it', () => {
        focus('Swap')
        focus('AssetDetails')

        const [first, second] = logEvent.mock.calls
        expect(first![0]).toMatch(/screen_view$/)
        expect(first![1]).toEqual({ screen_name: 'Swap' })
        expect(second![1]).toEqual({
            screen_name: 'AssetDetails',
            previous_screen: 'Swap',
        })
    })

    it('does not report the same screen twice in a row', () => {
        focus('Swap')
        focus('Swap')

        expect(logEvent).toHaveBeenCalledOnce()
    })

    it('leaves out a navigator that only holds other screens', () => {
        focus('Swap')
        focus('TabBar')
        focus('AssetDetails')

        expect(logEvent).toHaveBeenCalledTimes(2)
        expect(logEvent.mock.calls[1]![1]).toMatchObject({
            previous_screen: 'Swap',
        })
    })

    it('does not report the Home tab, only the screen its stack shows', () => {
        focus('AccountDetails')
        focus('Home')
        focus('AccountDetails')

        expect(logEvent).toHaveBeenCalledOnce()
    })

    it('reports the current screen again once analytics is allowed', () => {
        focus('OnboardingHome')
        logEvent.mockClear()

        reportCurrentScreen()

        expect(logEvent).toHaveBeenCalledExactlyOnceWith(
            expect.stringMatching(/screen_view$/),
            { screen_name: 'OnboardingHome' },
        )
    })

    it('has nothing to report before the first screen', () => {
        reportCurrentScreen()

        expect(logEvent).not.toHaveBeenCalled()
    })

    it('listens on every navigator that holds reported screens', () => {
        const silent = globSync(['routes/*.tsx', 'modules/**/*.tsx'], {
            cwd: sourceDirectory,
        })
            .filter(file => !file.includes('__'))
            .filter(file => {
                const source = readFileSync(join(sourceDirectory, file), 'utf8')
                return (
                    /<\w+\.Navigator\b/.test(source) &&
                    !source.includes('screenListeners={screenListeners}')
                )
            })
            .map(file => basename(file).replace(/(\.web)?\.tsx$/, ''))

        expect([...new Set(silent)].sort()).toEqual([
            'AssetDetailsContent',
            'BidaliRoutes',
            'CardTransactionDetailTabs',
            'MessagesScreen',
            'PeraCardTabNavigator',
            'ReceiveFundsRoutes',
            'SendFundsRoutes',
            'SigningRoutes',
        ])
    })

    it('lists every registered route or leaves it out on purpose', () => {
        expect(registeredRouteNames.size).toBeGreaterThan(150)

        const unknown = [...registeredRouteNames].filter(
            name =>
                !SCREEN_NAMES.includes(name) && !UNREPORTED_ROUTES.has(name),
        )
        expect(unknown).toEqual([])
    })
})
