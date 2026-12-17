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

import { renderHook } from '@test-utils/render'
import { act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({
    isAutoFundingActive: true,
    fundingAccount: { address: 'FUNDING' } as { address: string } | null,
    requirePinVerification: vi.fn(),
    disableAutoDraw: vi.fn(),
    setCardFundingType: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-card', async () => {
    const actual = await vi.importActual<object>('@perawallet/wallet-core-card')
    return {
        ...actual,
        setCardFundingType: mocks.setCardFundingType,
    }
})

vi.mock('@modules/security', () => ({
    useRequirePinVerification: () => ({
        requirePinVerification: mocks.requirePinVerification,
    }),
}))

vi.mock('../useIsCardAutoFundingActive', () => ({
    useIsCardAutoFundingActive: () => mocks.isAutoFundingActive,
}))

vi.mock('../useCardFundingAccount', () => ({
    useCardFundingAccount: () => mocks.fundingAccount,
}))

vi.mock('../useAutoDrawSwitch', () => ({
    useAutoDrawSwitch: () => ({
        enableAutoDraw: vi.fn(),
        disableAutoDraw: mocks.disableAutoDraw,
        canSwitchToAuto: vi.fn(),
        isPending: false,
    }),
}))

import { FundingType } from '@perawallet/wallet-core-card'
import { useStopCardAutoFunding } from '../useStopCardAutoFunding'

describe('useStopCardAutoFunding', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.isAutoFundingActive = true
        mocks.fundingAccount = { address: 'FUNDING' }
        mocks.requirePinVerification.mockResolvedValue(true)
        mocks.disableAutoDraw.mockResolvedValue(undefined)
    })

    const stop = async () => {
        const { result } = renderHook(() => useStopCardAutoFunding())
        let outcome: unknown
        await act(async () => {
            outcome = await result.current.stopAutoFunding()
        })
        return outcome
    }

    it('does nothing when auto funding is not in effect', async () => {
        mocks.isAutoFundingActive = false

        const outcome = await stop()

        expect(outcome).toBe('not-active')
        expect(mocks.requirePinVerification).not.toHaveBeenCalled()
        expect(mocks.disableAutoDraw).not.toHaveBeenCalled()
        expect(mocks.setCardFundingType).not.toHaveBeenCalled()
    })

    it('does nothing when the funding account is no longer in the wallet', async () => {
        mocks.fundingAccount = null

        const outcome = await stop()

        expect(outcome).toBe('not-active')
        expect(mocks.requirePinVerification).not.toHaveBeenCalled()
        expect(mocks.disableAutoDraw).not.toHaveBeenCalled()
    })

    it('returns cancelled without touching the chain when the PIN is refused', async () => {
        mocks.requirePinVerification.mockResolvedValue(false)

        const outcome = await stop()

        expect(outcome).toBe('cancelled')
        expect(mocks.disableAutoDraw).not.toHaveBeenCalled()
        expect(mocks.setCardFundingType).not.toHaveBeenCalled()
    })

    it('switches auto-draw off with the funding account, then records Manual', async () => {
        const outcome = await stop()

        expect(outcome).toBe('stopped')
        expect(mocks.disableAutoDraw).toHaveBeenCalledWith({
            address: 'FUNDING',
        })
        expect(mocks.setCardFundingType).toHaveBeenCalledWith(
            FundingType.Manual,
        )
        expect(mocks.disableAutoDraw.mock.invocationCallOrder[0]).toBeLessThan(
            mocks.setCardFundingType.mock.invocationCallOrder[0],
        )
    })

    it('rejects and leaves the stored funding type alone when the switch fails', async () => {
        mocks.disableAutoDraw.mockRejectedValue(new Error('algod down'))
        const { result } = renderHook(() => useStopCardAutoFunding())

        await act(async () => {
            await expect(result.current.stopAutoFunding()).rejects.toThrow(
                'algod down',
            )
        })

        expect(mocks.setCardFundingType).not.toHaveBeenCalled()
    })
})
