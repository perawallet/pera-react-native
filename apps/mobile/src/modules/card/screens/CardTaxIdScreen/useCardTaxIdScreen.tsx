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

import { useCallback, useMemo, useRef } from 'react'
import { useForm, type Control } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
    createTaxIdSchema,
    toTaxIdInput,
    US_ISO,
    useCardIssuance,
    useCardUserQuery,
    useRegistrationSettingsQuery,
    type SupportedCountry,
    type TaxIdFormValues,
} from '@perawallet/wallet-core-card'
import type { Optional } from '@perawallet/wallet-core-shared'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useLanguage } from '@hooks/useLanguage'
import { useBottomSheet } from '@modules/bottom-sheet'
import { usePreselectedCountryField } from '../../hooks'
import { useCardScope } from '../../hooks/useCardScope'
import {
    CardTaxIdConfirmationSheet,
    type CardTaxIdSheetResult,
} from '../../components/CardTaxIdConfirmationSheet'

/** Set on the field when Baanx refuses the format for the issuing country. */
const TAX_ID_REJECTED = 'tax-id-rejected'

export type UseCardTaxIdScreenResult = {
    control: Control<TaxIdFormValues>
    /** The user record hasn't answered, so the SSN-or-TIN choice is unknown. */
    isLoading: boolean
    /** A US resident gives the SSN instead of a TIN and its country. */
    isUsResident: boolean
    isValid: boolean
    tinError: Optional<string>
    ssnError: Optional<string>
    tinCountryError: Optional<string>
    selectedTinCountry: Optional<SupportedCountry>
    handleSelectTinCountry: () => void
    handleContinue: () => void
}

/**
 * Collects the tax ID Baanx needs before it issues a card, then retries the
 * order. Baanx keeps the first value, so it is confirmed in a sheet first.
 */
export const useCardTaxIdScreen = (): UseCardTaxIdScreenResult => {
    const scope = useCardScope()
    const { t } = useLanguage()
    const navigation = useAppNavigation()
    const { request } = useBottomSheet()
    const { retryOrder } = useCardIssuance(scope)
    const { data: user, isLoading } = useCardUserQuery(scope)
    const { data: settings } = useRegistrationSettingsQuery(scope)
    const residenceIso = user?.countryOfResidence ?? null
    const isUsResident = residenceIso === US_ISO

    const schema = useMemo(
        () => createTaxIdSchema({ isUsResident }),
        [isUsResident],
    )
    const {
        control,
        handleSubmit,
        setValue,
        setError,
        watch,
        formState: { isValid, errors },
    } = useForm<TaxIdFormValues>({
        resolver: zodResolver(schema),
        mode: 'onChange',
        defaultValues: { tin: '', tinCountry: '', ssn: '' },
    })

    const tinCountry = usePreselectedCountryField({
        serverIso: null,
        // Baanx refuses a US TIN country, so a US residence is no default.
        residenceIso: isUsResident ? null : residenceIso,
        countries: settings?.countries,
        pickerTitle: t('peraCard.additional_details.tin_country_label'),
        onChange: useCallback(
            (country: SupportedCountry) =>
                setValue('tinCountry', country.iso3166alpha2, {
                    shouldValidate: true,
                }),
            [setValue],
        ),
    })
    const countryName = tinCountry.selected?.name

    const tinValue = watch('tin')
    const ssnValue = watch('ssn')
    const rejectedMessage = isUsResident
        ? t('peraCard.tax_id.ssn_rejected')
        : t('peraCard.tax_id.tin_rejected', { country: countryName ?? '' })
    const fieldError = (
        message: Optional<string>,
        value: string,
        invalidMessage: string,
    ): Optional<string> => {
        if (message === TAX_ID_REJECTED) return rejectedMessage
        // A blank field stays quiet until the user has typed something.
        return message && value ? invalidMessage : undefined
    }
    const tinError = fieldError(
        errors.tin?.message,
        tinValue,
        t('peraCard.additional_details.tin_invalid'),
    )
    const ssnError = fieldError(
        errors.ssn?.message,
        ssnValue,
        t('peraCard.personal_details.ssn_invalid'),
    )
    const tinCountryError =
        errors.tinCountry?.message === 'tin-country-unsupported'
            ? t('peraCard.additional_details.tin_country_unsupported')
            : undefined

    // One sheet at a time: a double tap must not stack two confirmations.
    const isConfirmingRef = useRef(false)
    const submitForm = handleSubmit(async values => {
        if (isConfirmingRef.current) return
        isConfirmingRef.current = true
        try {
            const result = await request<CardTaxIdSheetResult>({
                contents: (
                    <CardTaxIdConfirmationSheet
                        input={toTaxIdInput(values, isUsResident)}
                        displayValue={
                            isUsResident ? values.ssn : values.tin.trim()
                        }
                        countryName={isUsResident ? undefined : countryName}
                    />
                ),
                options: { size: 'auto', enablePanDownToClose: true },
            })
            if (result === 'invalid') {
                setError(isUsResident ? 'ssn' : 'tin', {
                    type: 'server',
                    message: TAX_ID_REJECTED,
                })
                return
            }
            if (result !== 'saved') return
            // An earlier order refused for the missing tax ID disarmed
            // auto-ordering, so this attempt is fired explicitly.
            retryOrder()
            navigation.goBack()
        } finally {
            isConfirmingRef.current = false
        }
    })

    const handleContinue = useCallback(() => {
        void submitForm()
    }, [submitForm])

    return {
        control,
        isLoading,
        isUsResident,
        isValid,
        tinError,
        ssnError,
        tinCountryError,
        selectedTinCountry: tinCountry.selected,
        handleSelectTinCountry: tinCountry.handleSelect,
        handleContinue,
    }
}
