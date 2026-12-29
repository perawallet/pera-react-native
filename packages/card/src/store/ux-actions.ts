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

import type { Nullable } from '@perawallet/wallet-core-shared'
import { OnboardingStep, type CardUxState, type FundingType } from '../models'
import { useCardStore } from './ux-store'

export type CardOnboardingProgress = Pick<
    CardUxState,
    | 'onboardingStep'
    | 'onboardingId'
    | 'countryIso'
    | 'contactVerificationId'
    | 'email'
>

export const getCardOnboardingProgress = (): CardOnboardingProgress => {
    const {
        onboardingStep,
        onboardingId,
        countryIso,
        contactVerificationId,
        email,
    } = useCardStore.getState()
    return {
        onboardingStep,
        onboardingId,
        countryIso,
        contactVerificationId,
        email,
    }
}

export const getCardFundingType = (): Nullable<FundingType> =>
    useCardStore.getState().selectedFundingType

export const isEscrowCardCreated = (): boolean =>
    useCardStore.getState().escrowCardAddress !== null

export const isEscrowCardApproved = (): boolean =>
    isEscrowCardCreated() && useCardStore.getState().escrowCardApproved

/**
 * A card account was signed in or set up on this device. A reinstall or a
 * restored wallet forgets it, so false doesn't mean no card draws on chain.
 */
export const isCardKnownOnDevice = (): boolean => {
    const { onboardingStep, cardUserId, escrowCardAddress } =
        useCardStore.getState()
    return (
        onboardingStep === OnboardingStep.Completed ||
        cardUserId !== null ||
        escrowCardAddress !== null
    )
}

export const setCardOnboardingStep = (step: OnboardingStep): void =>
    useCardStore.getState().setOnboardingStep(step)

export const setCardFundingSourceAddress = (address: Nullable<string>): void =>
    useCardStore.getState().setConnectedFundingSourceAddress(address)

export const setCardFundingType = (type: Nullable<FundingType>): void =>
    useCardStore.getState().setSelectedFundingType(type)

export const resetCardOnboardingProgress = (): void =>
    useCardStore.getState().resetOnboardingProgress()

export const resetCardState = (): void => useCardStore.getState().resetState()
