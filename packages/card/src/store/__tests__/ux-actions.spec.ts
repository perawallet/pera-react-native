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

import { describe, test, expect, beforeEach, vi } from 'vitest'
import { toScopeKey } from '@perawallet/wallet-core-chain-contract'
import { FundingType, OnboardingStep } from '../../models'
import { useCardStore } from '../ux-store'
import { CardEscrowOtherNetworkError } from '../../api/escrow'
import {
    assertEscrowCardOnScope,
    getCardFundingType,
    getCardOnboardingProgress,
    isEscrowCardApproved,
    isCardKnownOnDevice,
    isEscrowCardCreated,
    resetCardOnboardingProgress,
    resetCardState,
    setCardFundingSourceAddress,
    setCardFundingType,
    setCardOnboardingStep,
} from '../ux-actions'

vi.mock('@perawallet/wallet-core-shared', async importOriginal => {
    const original =
        await importOriginal<typeof import('@perawallet/wallet-core-shared')>()
    return { ...original, registerStore: vi.fn() }
})

const state = () => useCardStore.getState()

const MAINNET = { chainId: 'algorand', networkId: 'mainnet' } as const
const TESTNET = { chainId: 'algorand', networkId: 'testnet' } as const

const onMainnet = {
    escrowCardAddress: 'ESCROW',
    escrowCardScopeKey: toScopeKey(MAINNET),
}

describe('card store readers and actions', () => {
    beforeEach(() => {
        state().resetState()
    })

    test('getCardOnboardingProgress reflects the onboarding fields', () => {
        useCardStore.setState({
            onboardingStep: OnboardingStep.Address,
            onboardingId: 'ob_1',
            countryIso: 'GB',
            contactVerificationId: 'cv_1',
            email: 'john@example.com',
        })

        expect(getCardOnboardingProgress()).toEqual({
            onboardingStep: OnboardingStep.Address,
            onboardingId: 'ob_1',
            countryIso: 'GB',
            contactVerificationId: 'cv_1',
            email: 'john@example.com',
        })
    })

    test('getCardFundingType is null until a type is selected', () => {
        expect(getCardFundingType()).toBeNull()

        useCardStore.setState({ selectedFundingType: FundingType.Auto })

        expect(getCardFundingType()).toBe(FundingType.Auto)
    })

    test('an escrow card is created on the network recorded with it', () => {
        expect(isEscrowCardCreated(MAINNET)).toBe(false)

        useCardStore.setState(onMainnet)

        expect(isEscrowCardCreated(MAINNET)).toBe(true)
        expect(isEscrowCardCreated(TESTNET)).toBe(false)
    })

    test('a recorded card with no network counts for none', () => {
        useCardStore.setState({
            escrowCardAddress: 'ESCROW',
            escrowCardScopeKey: null,
        })

        expect(isEscrowCardCreated(MAINNET)).toBe(false)
    })

    test("assertEscrowCardOnScope passes on the card's network and with no card", () => {
        expect(() => assertEscrowCardOnScope(TESTNET)).not.toThrow()

        useCardStore.setState(onMainnet)

        expect(() => assertEscrowCardOnScope(MAINNET)).not.toThrow()
    })

    test.each([toScopeKey(MAINNET), null])(
        'assertEscrowCardOnScope refuses a card recorded on %s',
        escrowCardScopeKey => {
            useCardStore.setState({
                escrowCardAddress: 'ESCROW',
                escrowCardScopeKey,
            })

            expect(() => assertEscrowCardOnScope(TESTNET)).toThrow(
                CardEscrowOtherNetworkError,
            )
        },
    )

    test.each([
        { onboardingStep: OnboardingStep.Completed },
        { cardUserId: 'user-1' },
        { escrowCardAddress: 'ESCROW' },
    ])('a card is known on the device with %o', state => {
        expect(isCardKnownOnDevice()).toBe(false)

        useCardStore.setState(state)

        expect(isCardKnownOnDevice()).toBe(true)
    })

    test('isEscrowCardApproved needs a card on the network and the approval flag', () => {
        useCardStore.setState({
            escrowCardAddress: null,
            escrowCardApproved: true,
        })
        expect(isEscrowCardApproved(MAINNET)).toBe(false)

        useCardStore.setState({ ...onMainnet, escrowCardApproved: false })
        expect(isEscrowCardApproved(MAINNET)).toBe(false)

        useCardStore.setState({ escrowCardApproved: true })
        expect(isEscrowCardApproved(MAINNET)).toBe(true)
        expect(isEscrowCardApproved(TESTNET)).toBe(false)
    })

    test('the setters write the fields they name', () => {
        setCardOnboardingStep(OnboardingStep.Address)
        setCardFundingSourceAddress('FUNDER')
        setCardFundingType(FundingType.Manual)

        expect(state().onboardingStep).toBe(OnboardingStep.Address)
        expect(state().connectedFundingSourceAddress).toBe('FUNDER')
        expect(state().selectedFundingType).toBe(FundingType.Manual)
    })

    test('resetCardOnboardingProgress restarts onboarding but keeps the escrow card', () => {
        useCardStore.setState({
            onboardingStep: OnboardingStep.Address,
            email: 'john@example.com',
            escrowCardAddress: 'ESCROW',
        })

        resetCardOnboardingProgress()

        expect(state().onboardingStep).toBe(OnboardingStep.EmailSend)
        expect(state().email).toBeNull()
        expect(state().escrowCardAddress).toBe('ESCROW')
    })

    test('resetCardState drops the escrow card too', () => {
        useCardStore.setState({ escrowCardAddress: 'ESCROW' })

        resetCardState()

        expect(state().escrowCardAddress).toBeNull()
    })
})
