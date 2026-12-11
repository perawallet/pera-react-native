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

import { Controller } from 'react-hook-form'
import { formatSsnInput } from '@perawallet/wallet-core-card'
import {
    PWButton,
    PWInput,
    PWScreen,
    PWSkeleton,
    PWText,
    PWView,
} from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import { CountrySelectorField } from '../../components/CountrySelectorField'
import { useCardTaxIdScreen } from './useCardTaxIdScreen'
import { useStyles } from './styles'

export const CardTaxIdScreen = () => {
    const { t } = useLanguage()
    const styles = useStyles()
    const {
        control,
        isLoading,
        isUsResident,
        isValid,
        tinError,
        ssnError,
        tinCountryError,
        selectedTinCountry,
        handleSelectTinCountry,
        handleContinue,
    } = useCardTaxIdScreen()

    if (isLoading) {
        return (
            <PWScreen testID='card-tax-id-loading'>
                <PWView style={styles.content}>
                    <PWView style={styles.fields}>
                        <PWSkeleton style={styles.fieldSkeleton} />
                        <PWSkeleton style={styles.fieldSkeleton} />
                    </PWView>
                </PWView>
            </PWScreen>
        )
    }

    return (
        <PWScreen testID='card-tax-id'>
            <PWView style={styles.content}>
                <PWText
                    variant='bodyLarge'
                    style={styles.body}
                >
                    {isUsResident
                        ? t('peraCard.tax_id.body_us')
                        : t('peraCard.tax_id.body')}
                </PWText>

                <PWView style={styles.fields}>
                    {isUsResident ? (
                        <Controller
                            control={control}
                            name='ssn'
                            render={({
                                field: { onChange, onBlur, value },
                            }) => (
                                <PWInput
                                    label={t(
                                        'peraCard.personal_details.ssn_label',
                                    )}
                                    value={value}
                                    onChangeText={text =>
                                        onChange(formatSsnInput(text))
                                    }
                                    onBlur={onBlur}
                                    keyboardType='number-pad'
                                    autoCorrect={false}
                                    renderErrorMessage
                                    errorStyle={styles.errorMessage}
                                    errorMessage={ssnError}
                                    testID='card-tax-id-ssn-input'
                                />
                            )}
                        />
                    ) : (
                        <>
                            <Controller
                                control={control}
                                name='tin'
                                render={({
                                    field: { onChange, onBlur, value },
                                }) => (
                                    <PWInput
                                        label={t(
                                            'peraCard.additional_details.tin_label',
                                        )}
                                        value={value}
                                        onChangeText={onChange}
                                        onBlur={onBlur}
                                        autoCapitalize='characters'
                                        autoCorrect={false}
                                        renderErrorMessage
                                        errorStyle={styles.errorMessage}
                                        errorMessage={tinError}
                                        testID='card-tax-id-tin-input'
                                    />
                                )}
                            />
                            <CountrySelectorField
                                label={t(
                                    'peraCard.additional_details.tin_country_label',
                                )}
                                placeholder={t(
                                    'peraCard.additional_details.country_placeholder',
                                )}
                                country={selectedTinCountry}
                                onPress={handleSelectTinCountry}
                                errorMessage={tinCountryError}
                                testID='card-tax-id-country-field'
                            />
                        </>
                    )}
                </PWView>

                <PWButton
                    variant='primary'
                    title={t('peraCard.tax_id.continue_button')}
                    onPress={handleContinue}
                    isDisabled={!isValid}
                    testID='card-tax-id-continue'
                />
            </PWView>
        </PWScreen>
    )
}
