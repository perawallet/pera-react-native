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
import { returnToEarlierKeystore } from '@perawallet/wallet-extension-provider'
import { restartApp } from '@utils/restartApp'
import { useEarlierKeystorePromptActions } from '../useEarlierKeystorePromptActions'

vi.mock('@utils/restartApp', () => ({ restartApp: vi.fn() }))

const returnToEarlierWallets = async () => {
    const { result } = renderHook(() => useEarlierKeystorePromptActions())
    await act(() => result.current.returnToEarlierWallets())
    return result.current
}

describe('useEarlierKeystorePromptActions', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('restarts on the earlier wallets', async () => {
        vi.mocked(returnToEarlierKeystore).mockResolvedValue(true)

        const { hasFailed, isReturning } = await returnToEarlierWallets()

        expect(hasFailed).toBe(false)
        // Nothing may be added to the store being closed before the restart.
        expect(isReturning).toBe(true)
        expect(restartApp).toHaveBeenCalledOnce()
    })

    it('stays and says so when it cannot switch', async () => {
        vi.mocked(returnToEarlierKeystore).mockResolvedValue(false)
        expect(await returnToEarlierWallets()).toMatchObject({
            hasFailed: true,
            isReturning: false,
        })

        vi.mocked(returnToEarlierKeystore).mockRejectedValue(new Error('x'))
        expect((await returnToEarlierWallets()).hasFailed).toBe(true)
        expect(restartApp).not.toHaveBeenCalled()
    })
})
