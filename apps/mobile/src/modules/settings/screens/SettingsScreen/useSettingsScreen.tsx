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

import { useCallback } from 'react'
import { Linking } from 'react-native'

import { getAllAccounts } from '@perawallet/wallet-core-accounts'
import {
    hasUnimportedLegacyAccounts,
    useMigrationGateStore,
} from '@perawallet/wallet-core-migrate'
import {
    deferToNextCycle,
    generateUniqueId,
    logger,
} from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'

import { ConfirmActionContent } from '@components/ConfirmActionContent'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useLanguage } from '@hooks/useLanguage'
import { useBottomSheet } from '@modules/bottom-sheet'
import { clearAccountsStore, useDeleteAllData } from '@hooks/useDeleteAllData'
import { DeleteAllSuccessContent } from '@modules/settings/components/DeleteAllSuccessContent'
import { useLeftoverDataStore } from '@modules/settings/hooks/useLeftoverDataStore'
import { createLeftoverDataRetry } from '@modules/settings/utils/leftoverDataRetry'
import { leftoverDataSheetRequest } from '@modules/settings/utils/leftoverDataSheet'
import { useWebView } from '@modules/webview'
import { routeCapabilities } from '@routes/capabilities'
import {
    useSettingsOptions,
    type SettingsOptionItem,
} from './useSettingsOptions'

import type { SettingsStackParamsList } from '@modules/settings/routes'

export const useSettingsScreen = () => {
    const navigation = useAppNavigation()
    const { t } = useLanguage()
    const { pushWebView } = useWebView()
    const { deleteAllData } = useDeleteAllData()
    const { request: requestBottomSheet } = useBottomSheet()
    const { settingsOptions } = useSettingsOptions()
    const requestLegacyImport = useMigrationGateStore(
        state => state.requestImport,
    )

    // Dynamic import: react-native-rate-app (behind RatingsContent) has no
    // web build of its own and is dead weight in the web bundle, since the
    // capability that renders this option is off there. Splitting it into
    // its own chunk keeps it out of the shipped web AppShell bundle.
    const openRatingModal = useCallback(async () => {
        const { RatingsContent } =
            await import('@modules/settings/components/RatingsContent')
        void requestBottomSheet({
            contents: <RatingsContent />,
            options: {
                size: 'auto',
                enablePanDownToClose: true,
            },
        })
    }, [requestBottomSheet])

    const goToSettingsPage = (route: keyof SettingsStackParamsList) => {
        navigation.push(route)
    }

    const openWebView = (url: string) => {
        if (!routeCapabilities.inAppWebView) {
            // oxlint-disable-next-line pera/no-unvalidated-open-url -- callers pass network config URLs
            void Linking.openURL(url)
            return
        }
        const id = generateUniqueId()
        // oxlint-disable-next-line pera/no-unvalidated-open-url -- callers pass network config URLs
        pushWebView({
            url,
            id,
        })
    }

    const handleTapEvent = (page: SettingsOptionItem) => {
        if (page.action === 'importLegacyWallets') {
            requestLegacyImport()
            return
        }
        if (page.action === 'scanRekeyed') {
            // Root-level flow, not a settings sub-screen: no sourceAddress
            // sweeps every signable key.
            navigation.navigate('RescanRekeyed', {
                screen: 'RescanRekeyedSelect',
                params: {},
            })
            return
        }
        if (page.route) {
            goToSettingsPage(page.route)
        } else if (page.url) {
            openWebView(page.url)
        } else {
            openRatingModal().catch(error => {
                logger.error('Failed to open rating modal', { error })
            })
        }
    }

    const goToOnboarding = useCallback(() => {
        void deferToNextCycle(() => {
            navigation.navigate('Onboarding', {
                screen: 'OnboardingHome',
            })
        })
    }, [navigation])

    const showDeleteSuccess = useCallback(async () => {
        await requestBottomSheet({
            contents: <DeleteAllSuccessContent />,
            options: {
                size: 'auto',
                enablePanDownToClose: true,
            },
        })

        clearAccountsStore()

        goToOnboarding()
    }, [goToOnboarding, requestBottomSheet])

    const reportLeftoverData = useCallback(async () => {
        const hasNewWallet = () => getAllAccounts().length > 0
        // Another extension page can have made one during the wipe.
        if (hasNewWallet()) return

        const retry = createLeftoverDataRetry()
        if (!routeCapabilities.deleteAllDataSuccessSheet) {
            // The wipe unmounts this screen's sheets; the next shell shows it.
            useLeftoverDataStore.getState().setRetry(retry)
            clearAccountsStore()
            return
        }

        // Before the sheet: clearing after it could drop a new wallet.
        clearAccountsStore()
        try {
            await requestBottomSheet(leftoverDataSheetRequest(retry))
        } catch (error) {
            logger.warn('Could not show the leftover data notice', { error })
            retry.dispose()
        }
        if (!hasNewWallet()) goToOnboarding()
    }, [goToOnboarding, requestBottomSheet])

    const openDeleteConfirm = useCallback(async () => {
        const mayHaveUnimportedAccounts = await hasUnimportedLegacyAccounts(
            getProvider().migration,
        ).catch((error: unknown) => {
            logger.warn('Could not check for unimported accounts', { error })
            return true
        })
        const confirmed = await requestBottomSheet<boolean>({
            contents: (
                <ConfirmActionContent
                    icon='trash'
                    iconVariant='error'
                    title={t('settings.main.remove_title')}
                    message={
                        mayHaveUnimportedAccounts
                            ? `${t('settings.main.remove_unimported_warning')}\n\n${t('settings.main.remove_message')}`
                            : t('settings.main.remove_message')
                    }
                    confirmLabel={t('settings.main.remove_confirm')}
                    cancelLabel={t('settings.main.remove_cancel')}
                    testID='settings_delete_all_confirm_bottom_sheet'
                    confirmTestID='settings_delete_all_confirm_button'
                    cancelTestID='settings_delete_all_cancel_button'
                />
            ),
            options: { size: 'auto', enablePanDownToClose: true },
        })
        if (!confirmed) return
        let hasLeftoverData: boolean
        try {
            ;({ hasLeftoverData } = await deleteAllData())
        } catch (error) {
            logger.error('Delete all data did not complete', { error })
            clearAccountsStore()
            return
        }
        if (hasLeftoverData) {
            await reportLeftoverData()
        } else if (routeCapabilities.deleteAllDataSuccessSheet) {
            await showDeleteSuccess()
        } else {
            // The vault shell owns navigation after the wipe.
            clearAccountsStore()
        }
    }, [
        requestBottomSheet,
        t,
        deleteAllData,
        showDeleteSuccess,
        reportLeftoverData,
    ])

    return {
        openDeleteConfirm,
        settingsOptions,
        handleTapEvent,
    }
}
