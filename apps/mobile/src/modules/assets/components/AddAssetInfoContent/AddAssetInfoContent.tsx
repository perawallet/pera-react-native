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
import {
    PWButton,
    PWImage,
    PWSheetLayout,
    PWText,
    PWView,
} from '@components/core'
import { useTheme } from '@rneui/themed'
import { SheetHeader } from '@modules/bottom-sheet'
import { useLanguage } from '@hooks/useLanguage'
import { useWebView } from '@modules/webview'
import { config } from '@perawallet/wallet-core-config'
import { useAddAssetInfoContent } from './useAddAssetInfoContent'
import { useStyles } from './styles'

import verificationBadgeLight from '@assets/images/verification-info-badge.png'
import verificationBadgeDark from '@assets/images/verification-info-badge-dark.png'

export type AddAssetInfoContentProps = Record<string, never>

export const AddAssetInfoContent = (_: AddAssetInfoContentProps = {}) => {
    const styles = useStyles()
    const { theme } = useTheme()
    const { t } = useLanguage()
    const { pushWebView } = useWebView()
    const { hasAddingNotes, hasOptInNote } = useAddAssetInfoContent()

    const heroImage =
        theme.mode === 'dark' ? verificationBadgeDark : verificationBadgeLight

    const handleLearnMore = useCallback(() => {
        pushWebView({ url: config.asaVerificationUrl })
    }, [pushWebView])

    return (
        <PWSheetLayout
            horizontalPadding='none'
            header={<SheetHeader title='' />}
        >
            <PWImage
                source={heroImage}
                style={styles.heroImage}
                resizeMode='cover'
            />

            <PWView style={styles.content}>
                <PWText
                    variant='h2'
                    style={styles.title}
                >
                    {t('asa_verification_info.title')}
                </PWText>

                <PWText style={styles.paragraph}>
                    {t('asa_verification_info.body_1')}
                </PWText>
                <PWText style={styles.paragraph}>
                    {t('asa_verification_info.body_2')}
                </PWText>
                <PWText style={styles.paragraph}>
                    {t('asa_verification_info.body_3')}
                </PWText>

                {hasAddingNotes && (
                    <>
                        <PWText
                            variant='h4'
                            style={styles.sectionTitle}
                        >
                            {t('add_asset.info.adding_title')}
                        </PWText>
                        {hasOptInNote && (
                            <PWText style={styles.paragraph}>
                                {t('add_asset.info.adding_opt_in')}
                            </PWText>
                        )}
                        <PWText style={styles.paragraph}>
                            {t('add_asset.info.adding_evm')}
                        </PWText>
                    </>
                )}

                <PWButton
                    title={t('asa_verification_info.learn_more')}
                    variant='secondary'
                    onPress={handleLearnMore}
                    testID='add_asset_info_learn_more'
                />
            </PWView>
        </PWSheetLayout>
    )
}
