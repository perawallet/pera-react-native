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
    PWIcon,
    PWLoadingIndicator,
    PWScreen,
    PWText,
    PWView,
} from '@components/core'
import { AddressDisplay } from '@components/AddressDisplay'
import { OfflineTolerantView } from '@components/OfflineTolerantView'
import { MultisigInfoCard } from '@components/MultisigInfoCard'
import { truncateMiddle } from '@perawallet/wallet-core-shared'
import { useLanguage } from '@hooks/useLanguage'
import { useNavigationHeader } from '@hooks/useNavigationHeader'
import { useImportSharedAccountScreen } from './useImportSharedAccountScreen'
import { useStyles } from './styles'

export const ImportSharedAccountScreen = () => {
    const styles = useStyles()
    const { t } = useLanguage()
    const {
        address,
        isLoading,
        isError,
        isOffline,
        threshold,
        participantAddresses,
        totalParticipants,
        isUserIncluded,
        canUserSign,
        isAlreadyImported,
        isAddDisabled,
        handleAddAccount,
        handleRetry,
        handleDismiss,
        handleIgnore,
    } = useImportSharedAccountScreen()

    // Render the title + scanned address in the navigation toolbar with a
    // back arrow. The screen is deeplink-entered, so there is no back stack
    // for the default header button — the arrow leaves the import flow.
    useNavigationHeader({
        left: (
            <PWIcon
                style={styles.headerBackButton}
                name='chevron-left'
                onPress={handleDismiss}
                accessibilityLabel={t('common.go_back.label')}
                testID='import-shared-account-close'
            />
        ),
        title: (
            <PWView style={styles.toolbarTitle}>
                <PWText variant='h4'>{t('multisig.import.title')}</PWText>
                <PWText
                    style={styles.toolbarAddress}
                    testID='import-shared-account-address'
                >
                    {truncateMiddle(address)}
                </PWText>
            </PWView>
        ),
    })

    if (isLoading) {
        return (
            <PWView
                style={styles.container}
                testID='import-shared-account-screen'
            >
                <PWView style={styles.centerState}>
                    <PWLoadingIndicator />
                    <PWText style={styles.stateBody}>
                        {t('multisig.import.loading')}
                    </PWText>
                </PWView>
            </PWView>
        )
    }

    if (isOffline) {
        return (
            <PWView
                style={styles.container}
                testID='import-shared-account-screen'
            >
                <OfflineTolerantView
                    isOffline
                    onRetry={handleRetry}
                    offlineTestID='import-shared-account-offline'
                    style={styles.centerState}
                >
                    {null}
                </OfflineTolerantView>
            </PWView>
        )
    }

    if (isError) {
        return (
            <PWView
                style={styles.container}
                testID='import-shared-account-screen'
            >
                <PWView style={styles.centerState}>
                    <PWText variant='h4'>
                        {t('multisig.import.error_title')}
                    </PWText>
                    <PWText style={styles.stateBody}>
                        {t('multisig.import.error_body')}
                    </PWText>
                    <PWButton
                        variant='secondary'
                        title={t('multisig.import.retry')}
                        onPress={handleRetry}
                        testID='import-shared-account-retry'
                    />
                </PWView>
            </PWView>
        )
    }

    return (
        <PWScreen
            style={styles.container}
            testID='import-shared-account-screen'
            footer={
                <PWView style={styles.footerContent}>
                    {isAlreadyImported && (
                        <PWText style={styles.alreadyImportedNote}>
                            {t('multisig.import.already_imported')}
                        </PWText>
                    )}
                    <PWView style={styles.bottomActions}>
                        <PWButton
                            variant='secondary'
                            title={t('multisig.import.ignore')}
                            onPress={handleIgnore}
                            paddingStyle='dense'
                            style={styles.ignoreButton}
                            testID='import-shared-account-ignore-button'
                        />
                        <PWButton
                            variant='primary'
                            title={t('multisig.import.add_to_accounts')}
                            onPress={handleAddAccount}
                            isDisabled={isAddDisabled}
                            paddingStyle='dense'
                            style={styles.addButton}
                            testID='import-shared-account-add-button'
                        />
                    </PWView>
                </PWView>
            }
        >
            <PWView style={styles.bodyContent}>
                <MultisigInfoCard
                    totalParticipants={totalParticipants}
                    threshold={threshold}
                    isUserIncluded={isUserIncluded}
                    canUserSign={canUserSign}
                    participantCountTestID='import-shared-account-participant-count'
                    thresholdTestID='import-shared-account-threshold'
                />

                <PWText
                    variant='h4'
                    style={styles.sectionHeading}
                >
                    {t('multisig.import.accounts_heading', {
                        count: totalParticipants,
                    })}
                </PWText>

                <PWView>
                    {participantAddresses.map((participant, index) => (
                        <AddressDisplay
                            key={`${participant}-${index}`}
                            address={participant}
                            showCopy={false}
                            forceShowIcon
                            contactAvatarVariant='highlighted'
                            textProps={{ variant: 'h4' }}
                            style={styles.participantRow}
                            testID={`import-participant-row-${participant}`}
                        />
                    ))}
                </PWView>
            </PWView>
        </PWScreen>
    )
}
