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

import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSecurityStore } from '@perawallet/wallet-core-security'
import {
    getProvider,
    hasKeyMaterial,
    startReplacementKeystore,
} from '@perawallet/wallet-extension-provider'
import { restartApp } from '@utils/restartApp'
import { useContinueWithoutKeys } from '../useContinueWithoutKeys'

vi.mock('@utils/restartApp', () => ({ restartApp: vi.fn() }))

const owner = () => vi.mocked(getProvider().biometrics.confirmDeviceOwner)
const isPinOwed = () => useSecurityStore.getState().legacyPinImport === 'owed'
const key = (name: string) =>
    `app.initialization_failed.keystore_missing.${name}`

const continueWithoutKeys = async () => {
    const { result } = renderHook(() => useContinueWithoutKeys())
    await act(() => result.current.continueWithoutKeys())
    return result.current
}

describe('useContinueWithoutKeys', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        useSecurityStore.getState().resetState()
        owner().mockResolvedValue('confirmed')
        vi.mocked(hasKeyMaterial).mockReturnValue(true)
        vi.mocked(startReplacementKeystore).mockImplementation(
            async beforeSwitch => (beforeSwitch() ? 'opened' : 'failed'),
        )
    })

    it.each([
        ['cancelled', null],
        ['no-passcode', key('no_passcode')],
        ['failed', key('failed')],
    ] as const)(
        'opens nothing when the device check is %s',
        async (outcome, errorKey) => {
            owner().mockResolvedValue(outcome)

            const result = await continueWithoutKeys()

            expect(startReplacementKeystore).not.toHaveBeenCalled()
            expect(restartApp).not.toHaveBeenCalled()
            expect(isPinOwed()).toBe(false)
            expect(result.errorKey).toBe(errorKey)
        },
    )

    it('asks for a new PIN before it switches, then restarts', async () => {
        vi.mocked(startReplacementKeystore).mockImplementation(
            async beforeSwitch => {
                expect(isPinOwed()).toBe(false)
                expect(beforeSwitch()).toBe(true)
                expect(isPinOwed()).toBe(true)
                return 'opened'
            },
        )

        const result = await continueWithoutKeys()

        expect(result.errorKey).toBeNull()
        expect(restartApp).toHaveBeenCalledOnce()
    })

    it('asks for no PIN when the wallet had none', async () => {
        vi.mocked(hasKeyMaterial).mockReturnValue(false)

        await continueWithoutKeys()

        expect(isPinOwed()).toBe(false)
        expect(restartApp).toHaveBeenCalledOnce()
    })

    it('restarts without a new PIN when the key reads again', async () => {
        vi.mocked(startReplacementKeystore).mockResolvedValue('key-readable')

        await continueWithoutKeys()

        expect(isPinOwed()).toBe(false)
        expect(restartApp).toHaveBeenCalledOnce()
    })

    it('stays on the screen when the store could not be opened', async () => {
        vi.mocked(startReplacementKeystore).mockResolvedValue('failed')

        const result = await continueWithoutKeys()

        expect(result.errorKey).toBe(key('failed'))
        expect(result.isContinuing).toBe(false)
        expect(restartApp).not.toHaveBeenCalled()
    })
})
