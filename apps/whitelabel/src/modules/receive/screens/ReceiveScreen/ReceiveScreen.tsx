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
    useNavigation,
    useRoute,
    type RouteProp,
} from '@react-navigation/native'
import { chainDisplayNameOf } from '@perawallet/wallet-core-chain-shared'
import {
    UIBanner,
    UIButton,
    UIChip,
    UIQRCode,
    UIScreen,
    UIText,
    UIView,
} from '@components/core'
import type { MainStackParamList } from '@navigation/types'
import { useT } from '../../../../i18n'
import { useReceive } from '../../hooks/useReceive'
import { QR_SIZE } from './constants'
import { useStyles } from './styles'

export const ReceiveScreen = () => {
    const t = useT()
    const styles = useStyles()
    const navigation = useNavigation()
    const { params } = useRoute<RouteProp<MainStackParamList, 'Receive'>>()
    const { chainIds, chainId, setChainId, address, copy, hasCopied } =
        useReceive(params?.chainId)
    const chainName = chainId ? (chainDisplayNameOf(chainId) ?? chainId) : ''

    return (
        <UIScreen
            title={t('receive.title')}
            onBack={navigation.goBack}
            backLabel={t('common.back')}
            isScrollable
            footer={
                address ? (
                    <UIButton
                        title={
                            hasCopied ? t('receive.copied') : t('receive.copy')
                        }
                        icon={hasCopied ? 'check' : 'copy'}
                        variant='secondary'
                        onPress={() => void copy()}
                        testID='receive-copy'
                    />
                ) : undefined
            }
        >
            {chainIds.length > 1 ? (
                <UIView style={styles.chips}>
                    {chainIds.map(id => (
                        <UIChip
                            key={id}
                            label={chainDisplayNameOf(id) ?? id}
                            isSelected={id === chainId}
                            onPress={() => setChainId(id)}
                        />
                    ))}
                </UIView>
            ) : null}
            {address ? (
                <>
                    <UIView style={styles.qr}>
                        <UIQRCode
                            value={address}
                            size={QR_SIZE}
                            accessibilityLabel={t('receive.qr_label', {
                                chain: chainName,
                            })}
                        />
                    </UIView>
                    <UIView style={styles.details}>
                        <UIText
                            align='center'
                            testID='receive-address'
                        >
                            {address}
                        </UIText>
                        <UIText
                            variant='caption'
                            color='textSecondary'
                            align='center'
                        >
                            {t('receive.network_note', { chain: chainName })}
                        </UIText>
                    </UIView>
                </>
            ) : (
                <UIBanner
                    tone='negative'
                    title={t('receive.unavailable_title')}
                    body={t('receive.unavailable_body')}
                />
            )}
        </UIScreen>
    )
}
