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
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { NAME_EXPIRED_SAVE_COPY } from '@utils/nameServiceCopy'
import { useNameVerification } from '../useNameVerification'

const mocks = vi.hoisted(() => ({
    verifyNameAddress: vi.fn(),
    errorToast: vi.fn(),
    sheetNotifier: { showNotification: vi.fn(), hideNotification: vi.fn() },
}))

vi.mock('@perawallet/wallet-core-names', () => ({
    verifyNameAddress: mocks.verifyNameAddress,
    nameServiceOf: () => 'nfd',
}))
vi.mock('@components/core', () => ({
    bottomSheetNotifier: { current: mocks.sheetNotifier },
}))
vi.mock('@hooks/useLanguage')
vi.mock('@hooks/useToast', () => ({
    useToast: () => ({ errorToast: mocks.errorToast }),
}))

const TESTNET: ChainScope = { chainId: 'algorand', networkId: 'testnet' }
const MAINNET: ChainScope = { chainId: 'algorand', networkId: 'mainnet' }

const heldVerdict = () => {
    let answer: (verdict: string) => void = () => {}
    let fail: (error: Error) => void = () => {}
    mocks.verifyNameAddress.mockImplementationOnce(
        () =>
            new Promise((resolve, reject) => {
                answer = resolve
                fail = reject
            }),
    )
    return {
        answer: (verdict: string) => answer(verdict),
        fail: (error: Error) => fail(error),
    }
}

const renderVerification = (scope: ChainScope | undefined = TESTNET) =>
    renderHook(
        (props: { scope: ChainScope | undefined }) =>
            useNameVerification(props.scope),
        { initialProps: { scope } },
    )

const lastSignal = (): AbortSignal =>
    mocks.verifyNameAddress.mock.lastCall?.[0].signal

describe('useNameVerification', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.verifyNameAddress.mockResolvedValue('verified')
    })

    it('answers true for a verified name, checked on its scope', async () => {
        const { result } = renderVerification()

        let isVerified: boolean | undefined
        await act(async () => {
            isVerified = await result.current.verifyName('alice.algo', 'ADDR')
        })

        expect(isVerified).toBe(true)
        expect(mocks.verifyNameAddress).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'alice.algo',
                address: 'ADDR',
                scope: TESTNET,
            }),
        )
        expect(mocks.errorToast).not.toHaveBeenCalled()
    })

    it.each([
        [
            'mismatch',
            'send_funds.destination.nfd_mismatch_title',
            'send_funds.destination.nfd_mismatch_body',
        ],
        [
            'expired',
            'send_funds.destination.name_expired_title',
            'send_funds.destination.name_expired_body',
        ],
        [
            'unavailable',
            'send_funds.destination.nfd_unavailable_title',
            'send_funds.destination.nfd_unavailable_body',
        ],
    ])('refuses a %s name and says why', async (verdict, title, body) => {
        mocks.verifyNameAddress.mockResolvedValue(verdict)
        const { result } = renderVerification()

        let isVerified: boolean | undefined
        await act(async () => {
            isVerified = await result.current.verifyName('alice.algo', 'ADDR')
        })

        expect(isVerified).toBe(false)
        expect(mocks.errorToast).toHaveBeenCalledWith(title, body, {
            notifier: mocks.sheetNotifier,
        })
    })

    it("uses the caller's copy for an expired name", async () => {
        mocks.verifyNameAddress.mockResolvedValue('expired')
        const { result } = renderHook(() =>
            useNameVerification(TESTNET, {
                expiredCopy: NAME_EXPIRED_SAVE_COPY,
            }),
        )

        await act(async () => {
            await result.current.verifyName('alice.algo', 'ADDR')
        })

        expect(mocks.errorToast).toHaveBeenCalledWith(
            'send_funds.destination.name_expired_title',
            'address_entry.name_expired_save_body',
            expect.anything(),
        )
    })

    it('answers false without a scope, and checks nothing', async () => {
        const { result } = renderHook(() => useNameVerification(undefined))

        let isVerified: boolean | undefined
        await act(async () => {
            isVerified = await result.current.verifyName('alice.algo', 'ADDR')
        })

        expect(isVerified).toBe(false)
        expect(mocks.verifyNameAddress).not.toHaveBeenCalled()
    })

    it('answers only the newest call', async () => {
        const older = heldVerdict()
        const newer = heldVerdict()
        const { result } = renderVerification()

        let first!: Promise<boolean>
        let second!: Promise<boolean>
        act(() => {
            first = result.current.verifyName('a.algo', 'A')
        })
        const firstSignal = lastSignal()
        act(() => {
            second = result.current.verifyName('b.algo', 'B')
        })
        await act(async () => older.answer('verified'))

        expect(firstSignal.aborted).toBe(true)
        await expect(first).resolves.toBe(false)
        expect(result.current.isVerifyingName).toBe(true)

        await act(async () => newer.answer('verified'))

        await expect(second).resolves.toBe(true)
        expect(result.current.isVerifyingName).toBe(false)
    })

    it('stops checking on cancel, and says nothing about a late answer', async () => {
        const held = heldVerdict()
        const { result } = renderVerification()
        let check!: Promise<boolean>
        act(() => {
            check = result.current.verifyName('a.algo', 'A')
        })

        act(() => result.current.cancelNameVerification())

        expect(lastSignal().aborted).toBe(true)
        expect(result.current.isVerifyingName).toBe(false)
        await act(async () => held.answer('mismatch'))
        await expect(check).resolves.toBe(false)
        expect(mocks.errorToast).not.toHaveBeenCalled()
    })

    it('aborts on unmount', () => {
        heldVerdict()
        const { result, unmount } = renderVerification()
        act(() => {
            void result.current.verifyName('a.algo', 'A')
        })

        unmount()

        expect(lastSignal().aborted).toBe(true)
    })

    it('aborts when the network changes', async () => {
        const held = heldVerdict()
        const { result, rerender } = renderVerification()
        let check!: Promise<boolean>
        act(() => {
            check = result.current.verifyName('a.algo', 'A')
        })

        rerender({ scope: MAINNET })

        expect(lastSignal().aborted).toBe(true)
        expect(result.current.isVerifyingName).toBe(false)
        await act(async () => held.answer('verified'))
        await expect(check).resolves.toBe(false)
    })

    it('keeps the same verifyName while the scope is the same', () => {
        const { result, rerender } = renderVerification()
        const { verifyName } = result.current

        rerender({ scope: { ...TESTNET } })

        expect(result.current.verifyName).toBe(verifyName)
    })

    it('passes on an error the check was not meant to raise', async () => {
        mocks.verifyNameAddress.mockRejectedValue(new Error('no adapter'))
        const { result } = renderVerification()

        await act(async () => {
            await expect(
                result.current.verifyName('a.algo', 'A'),
            ).rejects.toThrow('no adapter')
        })

        expect(result.current.isVerifyingName).toBe(false)
    })
})
