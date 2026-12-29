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
import { useRepeatSendGate } from '../useRepeatSendGate'

const mocks = vi.hoisted(() => ({
    checkRepeatSend: vi.fn(),
    request: vi.fn(),
}))
const SCOPE = { chainId: 'algorand', networkId: 'mainnet' }
const INTENT = { sender: 'A', receiver: 'B', assetId: '0', baseUnits: '1' }

vi.mock('@perawallet/wallet-core-transactions', () => ({
    checkRepeatSend: mocks.checkRepeatSend,
}))
vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheet: () => ({ request: mocks.request }),
}))
vi.mock('@components/ConfirmActionContent', () => ({
    ConfirmActionContent: () => null,
}))
vi.mock('@modules/transactions/hooks', () => ({
    useSendScope: () => SCOPE,
}))

const ask = async () => {
    const { result } = renderHook(() => useRepeatSendGate())
    let answer: unknown
    await act(async () => {
        answer = await result.current.confirmRepeatSend(INTENT)
    })
    return answer
}

describe('useRepeatSendGate', () => {
    beforeEach(() => vi.resetAllMocks())

    it('lets a send through without asking when no identical one is open', async () => {
        mocks.checkRepeatSend.mockResolvedValue('clear')

        expect(await ask()).toBe(true)
        expect(mocks.checkRepeatSend).toHaveBeenCalledWith(SCOPE, INTENT)
        expect(mocks.request).not.toHaveBeenCalled()
    })

    it.each([
        ['confirmed', true, true],
        ['dismissed', undefined, false],
    ])(
        'warns about an open identical send and answers when %s',
        async (_case, sheetResult, expected) => {
            mocks.checkRepeatSend.mockResolvedValue('may-land')
            mocks.request.mockResolvedValue(sheetResult)

            expect(await ask()).toBe(expected)
            expect(mocks.request).toHaveBeenCalledTimes(1)
        },
    )

    it.each([
        ['may-land', 'send_funds.repeat_send.body'],
        ['landed', 'send_funds.repeat_send.landed_body'],
    ])('says what became of the earlier send (%s)', async (state, message) => {
        mocks.checkRepeatSend.mockResolvedValue(state)

        await ask()

        expect(mocks.request.mock.calls[0][0].contents.props.message).toBe(
            message,
        )
    })

    it('does not hold the send back when the check itself fails', async () => {
        mocks.checkRepeatSend.mockRejectedValue(new Error('db'))

        expect(await ask()).toBe(true)
    })
})
