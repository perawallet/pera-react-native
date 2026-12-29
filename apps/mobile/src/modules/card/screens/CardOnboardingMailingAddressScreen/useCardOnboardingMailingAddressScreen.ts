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

import { createElement, useCallback, useState } from 'react'
import { useForm, type Control, type FieldErrors } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
    hasCardSession,
    mailingAddressSchema,
    OnboardingStep,
    useCardStore,
    useSubmitMailingAddressMutation,
    type MailingAddressFormValues,
    type SupportedUsState,
} from '@perawallet/wallet-core-card'
import { i18nKey } from '@perawallet/wallet-core-chain-contract'
import type { Optional } from '@perawallet/wallet-core-shared'
import { useBottomSheet } from '@modules/bottom-sheet'
import { CardUsStatePickerContent } from '@modules/card/components/CardUsStatePicker'
import { useCardErrorToast, useCardOnboardingRouter } from '@modules/card/hooks'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useToast } from '@hooks/useToast'
import { useLanguage } from '@hooks/useLanguage'
import { cardFunnel } from '../../utils/cardFunnel'
import { useCardScope } from '../../hooks/useCardScope'

export type UseCardOnboardingMailingAddressScreenResult = {
    control: Control<MailingAddressFormValues>
    errors: FieldErrors<MailingAddressFormValues>
    isValid: boolean
    isSubmitting: boolean
    selectedUsState: Optional<SupportedUsState>
    handleSelectUsState: () => void
    handleConfirm: () => void
}

/** US residents who ship the card somewhere other than their residence; KYC follows. */
export const useCardOnboardingMailingAddressScreen =
    (): UseCardOnboardingMailingAddressScreenResult => {
        const scope = useCardScope()
        const { t } = useLanguage()
        const navigation = useAppNavigation()
        const { goToNextStep } = useCardOnboardingRouter()
        const { errorToast } = useToast()
        const { request } = useBottomSheet()
        const showError = useCardErrorToast({
            titleKey: i18nKey('peraCard.address.error_title'),
            bodyKey: i18nKey('peraCard.address.error_body'),
        })
        const onboardingId = useCardStore(state => state.onboardingId)
        const submitMailingAddress = useSubmitMailingAddressMutation(scope)

        const [selectedUsState, setSelectedUsState] =
            useState<Optional<SupportedUsState>>(undefined)

        const {
            control,
            handleSubmit,
            setValue,
            formState: { isValid, errors },
        } = useForm<MailingAddressFormValues>({
            resolver: zodResolver(mailingAddressSchema),
            mode: 'onChange',
            defaultValues: {
                addressLine1: '',
                addressLine2: '',
                city: '',
                zip: '',
                usState: '',
            },
        })

        const handleSelectUsState = useCallback(() => {
            const openPicker = async () => {
                const usState = await request<SupportedUsState>({
                    contents: createElement(CardUsStatePickerContent),
                    // The picker owns a scrollable list, so it manages its own
                    // layout; `false` gives that list a bounded height to scroll.
                    options: { size: 'full', autoCreateContainer: false },
                })
                if (!usState) return
                setSelectedUsState(usState)
                setValue('usState', usState.postalAbbreviation, {
                    shouldValidate: true,
                })
            }
            void openPicker()
        }, [request, setValue])

        const submitForm = handleSubmit(async values => {
            // Back from the KYC entry screen: this step already created the
            // account, so a second save has nothing to do.
            if (hasCardSession(scope)) {
                goToNextStep({ localStep: OnboardingStep.Verification })
                return
            }
            // Set by email/verify; if missing, re-verify rather than submit an
            // empty onboarding id.
            if (onboardingId === null) {
                errorToast(
                    t('peraCard.address.error_title'),
                    t('peraCard.address.error_body'),
                )
                navigation.navigate('CardOnboardingEmailVerify')
                return
            }
            try {
                await submitMailingAddress.mutateAsync({
                    onboardingId,
                    addressLine1: values.addressLine1,
                    city: values.city,
                    zip: values.zip,
                    usState: values.usState,
                    ...(values.addressLine2
                        ? { addressLine2: values.addressLine2 }
                        : {}),
                })
                cardFunnel.step('mailing_address')
                goToNextStep({ localStep: OnboardingStep.Verification })
            } catch (error) {
                cardFunnel.failed('mailing_address', error)
                await showError(error)
            }
        })

        const handleConfirm = () => {
            void submitForm()
        }

        return {
            control,
            errors,
            isValid,
            isSubmitting: submitMailingAddress.isPending,
            selectedUsState,
            handleSelectUsState,
            handleConfirm,
        }
    }
