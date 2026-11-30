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

import { PWLoadingOverlay, PWScreen } from '@components/core'
import { ScreenHeader } from '@components/ScreenHeader'
import { useLanguage } from '@hooks/useLanguage'
import { AccountPicker } from '@components/AccountPicker'
import { useRekeyToQuantumSelectTargetScreen } from './useRekeyToQuantumSelectTargetScreen'

export const RekeyToQuantumSelectTargetScreen = () => {
    const { t } = useLanguage()
    const {
        targets,
        chainId,
        handleSelect,
        canCreateQuantumAccount,
        isCreatingQuantumAccount,
        creatingTitleKey,
        handleCreateQuantumAccount,
    } = useRekeyToQuantumSelectTargetScreen()

    return (
        <>
            <PWScreen
                scroll='never'
                testID='rekey-to-quantum-select-target-screen'
            >
                <ScreenHeader
                    title={t('rekey.to_quantum.select.title')}
                    description={t('rekey.to_quantum.select.subtitle')}
                />

                <AccountPicker
                    accounts={targets}
                    onSelect={handleSelect}
                    emptyState={{
                        visual: 'quantumAccounts',
                        title: t('rekey.to_quantum.select.empty_title'),
                        body: t('rekey.to_quantum.select.empty'),
                        action: canCreateQuantumAccount
                            ? {
                                  label: t(
                                      'rekey.to_quantum.select.empty_action',
                                  ),
                                  onPress: handleCreateQuantumAccount,
                                  testID: 'rekey_quantum_create_button',
                              }
                            : undefined,
                    }}
                    rowTestIDPrefix='rekey-target-row'
                    chainId={chainId}
                />
            </PWScreen>

            <PWLoadingOverlay
                isVisible={isCreatingQuantumAccount}
                title={t(creatingTitleKey)}
            />
        </>
    )
}
