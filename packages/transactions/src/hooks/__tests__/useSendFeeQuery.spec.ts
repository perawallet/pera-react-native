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

// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { renderHook } from '@testing-library/react'
import { Decimal } from 'decimal.js'
import {
    i18nKey,
    type ChainScope,
    type FeeEstimate,
} from '@perawallet/wallet-core-chain-contract'
import { useMinFeeForSender } from '@perawallet/wallet-core-signing'
import { sendFlowChainAdapters } from '../../chain-adapter'
import { useTransferFeeEstimateQuery } from '../useTransferFeeEstimateQuery'
import { useSendFeeQuery } from '../useSendFeeQuery'

vi.mock('@perawallet/wallet-core-signing', () => ({
    useMinFeeForSender: vi.fn(),
}))

vi.mock('../../chain-adapter', () => ({
    sendFlowChainAdapters: { has: vi.fn(), get: vi.fn() },
}))

const protocol = vi.hoisted(() => ({ canChooseFeePreset: true }))
vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    getChainDescriptor: () => ({ protocol }),
}))

vi.mock('../useTransferFeeEstimateQuery', () => ({
    useTransferFeeEstimateQuery: vi.fn(),
}))

const ALGORAND: ChainScope = { chainId: 'algorand', networkId: 'mainnet' }
const ETHEREUM: ChainScope = { chainId: 'ethereum', networkId: 'mainnet' }

const preset = (
    id: string,
    amount: number,
    maxAmount?: number,
): FeeEstimate['presets'][number] => ({
    id,
    label: { key: i18nKey(`fee.${id}`) },
    amount: new Decimal(amount),
    ...(maxAmount !== undefined && { maxAmount: new Decimal(maxAmount) }),
})

const ESTIMATE: FeeEstimate = {
    assetRef: { chainId: 'ethereum', assetId: 'native' },
    presets: [
        preset('slow', 10, 20),
        preset('normal', 30, 40),
        preset('fast', 50, 60),
    ],
    defaultPresetId: 'normal',
}

const minFeeEstimate = (minFee: Decimal): FeeEstimate => ({
    assetRef: { chainId: 'algorand', assetId: '0' },
    presets: [preset('only', minFee.toNumber())],
    defaultPresetId: 'only',
})

const givenEstimate = (data: FeeEstimate) =>
    (useTransferFeeEstimateQuery as Mock).mockReturnValue({
        data,
        isPending: false,
        isError: false,
    })

const renderEthereum = (feePresetId?: string) =>
    renderHook(() =>
        useSendFeeQuery({
            scope: ETHEREUM,
            senderAddress: '0xSENDER',
            assetId: 'native',
            feePresetId,
        }),
    )

const renderAlgorand = (feePresetId?: string) =>
    renderHook(() =>
        useSendFeeQuery({
            scope: ALGORAND,
            senderAddress: 'SENDER',
            assetId: '0',
            feePresetId,
        }),
    )

const mockRefresh = vi.fn()
const mockMinFeeRefresh = vi.fn()
const minFeeResult = {
    minFee: undefined,
    isPending: false,
    error: null,
    isRetrying: false,
    refresh: mockMinFeeRefresh,
}

describe('useSendFeeQuery', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        protocol.canChooseFeePreset = true
        ;(sendFlowChainAdapters.get as Mock).mockReturnValue({
            minFeeEstimate,
        })
        ;(sendFlowChainAdapters.has as Mock).mockImplementation(
            (chainId: string) => chainId === 'algorand',
        )
        ;(useMinFeeForSender as Mock).mockReturnValue(minFeeResult)
        ;(useTransferFeeEstimateQuery as Mock).mockReturnValue({
            data: undefined,
            isPending: false,
            isError: false,
            refresh: mockRefresh,
        })
    })

    it('keeps the PQ-aware sender fee on a chain with a send-flow adapter', () => {
        ;(useMinFeeForSender as Mock).mockReturnValue({
            ...minFeeResult,
            minFee: 3000n,
        })

        const { result } = renderHook(() =>
            useSendFeeQuery({
                scope: ALGORAND,
                senderAddress: 'SENDER',
                assetId: '0',
                feePresetId: 'normal',
            }),
        )

        expect(useMinFeeForSender).toHaveBeenCalledWith('SENDER', 'algorand')
        expect(useTransferFeeEstimateQuery).toHaveBeenCalledWith(undefined, {
            isLive: undefined,
        })
        expect(result.current).toEqual({
            feeAmount: new Decimal(3000),
            maxFeeAmount: new Decimal(3000),
            presets: minFeeEstimate(new Decimal(3000)).presets,
            selectedPreset: preset('only', 3000),
            canChoosePreset: false,
            isPending: false,
            isError: false,
            error: null,
            isRetrying: false,
            refresh: expect.any(Function),
        })
    })

    it('re-runs the transfer estimate on refresh', () => {
        const { result } = renderHook(() =>
            useSendFeeQuery({
                scope: ETHEREUM,
                senderAddress: '0xSENDER',
                assetId: 'native',
                feePresetId: 'normal',
            }),
        )

        result.current.refresh()

        expect(mockRefresh).toHaveBeenCalledTimes(1)
    })

    it('reports a failed fee parameters load on a chain with a send-flow adapter', () => {
        const error = new Error('offline')
        ;(useMinFeeForSender as Mock).mockReturnValue({
            ...minFeeResult,
            error,
            isRetrying: true,
        })

        const { result } = renderHook(() =>
            useSendFeeQuery({
                scope: ALGORAND,
                senderAddress: 'SENDER',
                assetId: '0',
                feePresetId: 'normal',
            }),
        )

        expect(result.current).toMatchObject({
            maxFeeAmount: undefined,
            isError: true,
            error,
            isRetrying: true,
        })
    })

    it('reloads the fee parameters on refresh with a send-flow adapter', () => {
        const { result } = renderHook(() =>
            useSendFeeQuery({
                scope: ALGORAND,
                senderAddress: 'SENDER',
                assetId: '0',
                feePresetId: 'normal',
            }),
        )

        result.current.refresh()

        expect(mockMinFeeRefresh).toHaveBeenCalledTimes(1)
        expect(mockRefresh).not.toHaveBeenCalled()
    })

    it('prices the transfer through the transfer adapter on a chain without a send-flow adapter', () => {
        renderHook(() =>
            useSendFeeQuery({
                scope: ETHEREUM,
                senderAddress: '0xSENDER',
                assetId: 'native',
                recipient: '0xRECEIVER',
                amount: new Decimal(5),
                feePresetId: 'normal',
            }),
        )

        expect(useTransferFeeEstimateQuery).toHaveBeenCalledWith(
            {
                intent: {
                    kind: 'transfer',
                    from: '0xSENDER',
                    to: '0xRECEIVER',
                    assetRef: { chainId: 'ethereum', assetId: 'native' },
                    amount: new Decimal(5),
                },
                scope: ETHEREUM,
            },
            { isLive: undefined },
        )
    })

    it('prices against the sender before a receiver and amount are chosen', () => {
        renderHook(() =>
            useSendFeeQuery({
                scope: ETHEREUM,
                senderAddress: '0xSENDER',
                assetId: 'native',
                feePresetId: 'normal',
            }),
        )

        expect(useTransferFeeEstimateQuery).toHaveBeenCalledWith(
            expect.objectContaining({
                intent: expect.objectContaining({
                    to: '0xSENDER',
                    amount: new Decimal(0),
                }),
            }),
            { isLive: undefined },
        )
    })

    it('asks for a live estimate only when the caller does', () => {
        renderHook(() =>
            useSendFeeQuery({
                scope: ETHEREUM,
                senderAddress: '0xSENDER',
                assetId: 'native',
                feePresetId: 'normal',
                isLive: true,
            }),
        )

        expect(useTransferFeeEstimateQuery).toHaveBeenCalledWith(
            expect.anything(),
            { isLive: true },
        )
    })

    it("reads the chosen preset's expected and most-chargeable fee", () => {
        givenEstimate(ESTIMATE)

        const { result } = renderEthereum('fast')

        expect(result.current.feeAmount).toEqual(new Decimal(50))
        expect(result.current.maxFeeAmount).toEqual(new Decimal(60))
        expect(result.current.selectedPreset).toBe(ESTIMATE.presets[2])
        expect(result.current.presets).toBe(ESTIMATE.presets)
        expect(result.current.canChoosePreset).toBe(true)
    })

    it.each([undefined, 'a-preset-from-another-chain'])(
        "prices the chain's default preset when the chosen id is %s",
        feePresetId => {
            givenEstimate(ESTIMATE)

            const { result } = renderEthereum(feePresetId)

            expect(result.current.selectedPreset).toBe(ESTIMATE.presets[1])
            expect(result.current.feeAmount).toEqual(new Decimal(30))
        },
    )

    it('takes the expected fee as the most chargeable on a preset with no maximum', () => {
        givenEstimate({
            ...ESTIMATE,
            presets: [preset('normal', 30), preset('fast', 50)],
        })

        const { result } = renderEthereum()

        expect(result.current.maxFeeAmount).toEqual(new Decimal(30))
    })

    it('offers no choice between presets when the estimate has a single one', () => {
        givenEstimate({ ...ESTIMATE, presets: [preset('normal', 30)] })

        const { result } = renderEthereum()

        expect(result.current.canChoosePreset).toBe(false)
    })

    it('offers no choice on a chain that does not let the sender pick', () => {
        protocol.canChooseFeePreset = false
        givenEstimate(ESTIMATE)

        const { result } = renderEthereum()

        expect(result.current.canChoosePreset).toBe(false)
    })

    it('has no preset until the fee parameters of a send-flow chain load', () => {
        const { result } = renderAlgorand()

        expect(result.current.presets).toBeUndefined()
        expect(result.current.selectedPreset).toBeUndefined()
        expect(result.current.canChoosePreset).toBe(false)
    })

    it('has no preset until the transfer estimate lands', () => {
        const { result } = renderEthereum()

        expect(result.current.presets).toBeUndefined()
        expect(result.current.selectedPreset).toBeUndefined()
        expect(result.current.canChoosePreset).toBe(false)
    })

    it('estimates nothing until the sender and asset are known', () => {
        const { result } = renderHook(() =>
            useSendFeeQuery({
                scope: ETHEREUM,
                senderAddress: undefined,
                assetId: 'native',
                feePresetId: 'normal',
            }),
        )

        expect(useTransferFeeEstimateQuery).toHaveBeenCalledWith(undefined, {
            isLive: undefined,
        })
        expect(result.current.maxFeeAmount).toBeUndefined()
    })

    it('reports a failed estimate as an error rather than a zero fee', () => {
        const failure = new Error('insufficient funds')
        ;(useTransferFeeEstimateQuery as Mock).mockReturnValue({
            data: undefined,
            isPending: false,
            isError: true,
            error: failure,
            isRetrying: true,
        })

        const { result } = renderHook(() =>
            useSendFeeQuery({
                scope: ETHEREUM,
                senderAddress: '0xSENDER',
                assetId: 'native',
                feePresetId: 'normal',
            }),
        )

        expect(result.current.isError).toBe(true)
        expect(result.current.error).toBe(failure)
        expect(result.current.isRetrying).toBe(true)
        expect(result.current.maxFeeAmount).toBeUndefined()
    })
})
