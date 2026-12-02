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

import { useNavigation } from '@react-navigation/native'
import { UIBanner, UIButton, UIScreen, UIText } from '@components/core'
import { useT } from '../../../../i18n'
import { useSettingsRemoveWalletScreen } from './useSettingsRemoveWalletScreen'

// The screen is the destructive confirmation step: the wipe needs this
// button and then the PIN.
export const SettingsRemoveWalletScreen = () => {
    const t = useT()
    const navigation = useNavigation()
    const { confirm, isRemoving, hasFailed, isBackupRequired, backUpFirst } =
        useSettingsRemoveWalletScreen()
    // No back button while the wipe runs; the hook holds the gestures.
    const back = isRemoving
        ? {}
        : { onBack: navigation.goBack, backLabel: t('common.back') }

    return (
        <UIScreen
            title={t('settings.remove_wallet.title')}
            {...back}
            isScrollable
            footer={
                <>
                    <UIButton
                        variant='destructive'
                        title={t('settings.remove_wallet.confirm')}
                        icon='trash'
                        onPress={() => void confirm()}
                        isLoading={isRemoving}
                        testID='settings-remove-wallet-confirm'
                    />
                    <UIButton
                        variant='ghost'
                        title={t('common.cancel')}
                        onPress={navigation.goBack}
                        isDisabled={isRemoving}
                        testID='settings-remove-wallet-cancel'
                    />
                </>
            }
        >
            <UIText>{t('settings.remove_wallet.body')}</UIText>
            {isBackupRequired ? (
                <UIBanner
                    tone='negative'
                    title={t('settings.remove_wallet.not_backed_up_title')}
                    body={t('settings.remove_wallet.not_backed_up_body')}
                    actionLabel={t('settings.remove_wallet.back_up_first')}
                    onAction={backUpFirst}
                />
            ) : (
                <UIBanner
                    tone='negative'
                    title={t('settings.remove_wallet.warning')}
                />
            )}
            {hasFailed ? (
                <UIBanner
                    tone='negative'
                    title={t('settings.remove_wallet.failed')}
                />
            ) : null}
        </UIScreen>
    )
}
