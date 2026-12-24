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

// A Pera 6 PIN the import could not read must not leave the wallet open.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { act, fireEvent, render, screen, waitFor } from '@test-utils/render'
import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import { hasSecret } from '@perawallet/wallet-core-kms'
import {
    PIN_RECORD_KEY_ID,
    useSecurityStore,
} from '@perawallet/wallet-core-security'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { useBottomSheetStore } from '@modules/bottom-sheet'
import { usePromptStore } from '@modules/prompts/store'

vi.mock('@modules/onboarding/hooks/useTermsAcceptance', () => ({
    useTermsAcceptance: () => ({
        currentVersion: '2',
        needsAcceptance: false,
        acceptCurrentTerms: vi.fn(),
    }),
}))

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-accounts')
    >()),
    useHasAccounts: () => true,
}))

// Every preference reads as set, the imported "don't ask again" included.
vi.mock('@perawallet/wallet-core-settings', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-settings')
    >()),
    usePreferences: () => ({
        getPreference: () => true,
        setPreference: vi.fn(),
    }),
    useAnalyticsConsent: () => ({ consent: 'granted', setConsent: vi.fn() }),
}))

import { PromptContainer } from '@modules/prompts'

const enterPin = async (pin: string): Promise<void> => {
    await waitFor(() => expect(screen.getByTestId('numpad_key_0')).toBeTruthy())
    for (const digit of pin) {
        await act(async () => {
            fireEvent.click(screen.getByTestId(`numpad_key_${digit}`))
        })
    }
}

describe('Flow: replacing a Pera 6 PIN that could not be read', () => {
    beforeEach(() => {
        resetTestKeystore()
        act(() => useSecurityStore.getState().oweLegacyPinImport())
    })

    afterEach(() => {
        act(() => {
            usePromptStore.getState().resetState()
            useBottomSheetStore.getState().resetState()
            useSecurityStore.getState().resetState()
        })
        resetTestKeystore()
    })

    it('Given a mistyped first PIN, when the confirmation does not match, then the user can start over', async () => {
        render(<PromptContainer />)

        await enterPin('123456')
        await screen.findByText('security.pin.confirm_title')
        await enterPin('654321')
        await screen.findByText('prompts.security.pin_required_title')
        expect(hasSecret(PIN_RECORD_KEY_ID)).toBe(false)

        await enterPin('654321')
        await screen.findByText('security.pin.confirm_title')
        await enterPin('654321')
        await waitFor(() =>
            expect(screen.queryByTestId('pin_required_prompt')).toBeNull(),
        )
        expect(hasSecret(PIN_RECORD_KEY_ID)).toBe(true)
    })

    it('Given saving the PIN fails once, when the user tries again, then it is saved', async () => {
        const { secrets } = getProvider().key.store
        if (!secrets) throw new Error('Test keystore has no secrets')
        vi.spyOn(secrets, 'put').mockRejectedValueOnce(new Error('disk full'))
        render(<PromptContainer />)

        await enterPin('123456')
        await screen.findByText('security.pin.confirm_title')
        await enterPin('123456')
        await screen.findByText('prompts.security.pin_required_title')
        expect(useSecurityStore.getState().legacyPinImport).toBe('owed')

        await enterPin('123456')
        await screen.findByText('security.pin.confirm_title')
        await enterPin('123456')
        await waitFor(() =>
            expect(screen.queryByTestId('pin_required_prompt')).toBeNull(),
        )
        expect(hasSecret(PIN_RECORD_KEY_ID)).toBe(true)
    })

    it('Given the old PIN is owed, when the app opens, then it stays covered until a new PIN is saved', async () => {
        render(<PromptContainer />)

        expect(await screen.findByTestId('pin_required_prompt')).toBeTruthy()
        expect(useBottomSheetStore.getState().isPresentationHeld).toBe(true)

        await enterPin('123456')
        await screen.findByText('security.pin.confirm_title')
        expect(useSecurityStore.getState().legacyPinImport).toBe('owed')
        await enterPin('123456')

        await waitFor(() =>
            expect(screen.queryByTestId('pin_required_prompt')).toBeNull(),
        )
        expect(hasSecret(PIN_RECORD_KEY_ID)).toBe(true)
        expect(useSecurityStore.getState().legacyPinImport).toBe('settled')
    })
})
