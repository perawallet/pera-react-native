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

import type { ReactNode } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Decimal } from 'decimal.js'
import { render, fireEvent, screen, within } from '@test-utils/render'
import { nativeAssetFor, type PeraAsset } from '@perawallet/wallet-core-assets'
import { formatNumber } from '@perawallet/wallet-core-shared'
import {
    i18nKey,
    type ChainId,
    type ChainScope,
    type FeePreset,
} from '@perawallet/wallet-core-chain-contract'
import { PWText } from '@components/core'
import { PreferredAmount } from '@components/PreferredAmount'
import { FeeRow, FEE_ROW_TEST_ID, type FeeRowProps } from '..'

vi.mock('@perawallet/wallet-core-chain-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-chain-shared')
    >()),
    useChainHasL1DataFee: (chainId: string) => chainId === 'layer2chain',
}))

vi.mock('@perawallet/wallet-core-assets', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-assets')
    >()),
    nativeAssetFor: vi.fn(),
}))

vi.mock('@components/PreferredAmount', () => ({
    PreferredAmount: vi.fn(() => null),
}))

vi.mock('@components/InfoButton', async () => {
    const { PWView } = await import('@components/core')
    return {
        InfoButton: ({
            testID,
            children,
        }: {
            testID?: string
            children?: ReactNode
        }) => <PWView testID={testID}>{children}</PWView>,
    }
})

// Echo interpolation params so a label proves which values it was given.
vi.mock('@hooks/useLanguage', () => ({
    useLanguage: () => ({
        currentLanguage: 'en-US',
        t: (key: string, params?: Record<string, unknown>) =>
            params ? `${key} ${JSON.stringify(params)}` : key,
    }),
}))

const SCOPE = {
    chainId: 'testchain',
    networkId: 'mainnet',
} as unknown as ChainScope

const NATIVE_ASSET = {
    assetId: 'native',
    unitName: 'TKN',
    name: 'Token',
    decimals: 6,
} as PeraAsset

const preset = (
    id: string,
    amount: number,
    extra: {
        maxAmount?: number
        estimatedWaitSeconds?: number
    } = {},
): FeePreset => ({
    id,
    label: { key: i18nKey(`send_funds.fee.${id}`) },
    amount: new Decimal(amount),
    ...(extra.maxAmount !== undefined && {
        maxAmount: new Decimal(extra.maxAmount),
    }),
    ...(extra.estimatedWaitSeconds !== undefined && {
        estimatedWaitSeconds: extra.estimatedWaitSeconds,
    }),
})

const PRESETS = [
    preset('slow', 1000, { maxAmount: 1500, estimatedWaitSeconds: 90 }),
    preset('normal', 2000, { maxAmount: 3000, estimatedWaitSeconds: 36 }),
    preset('fast', 5000, { maxAmount: 8000, estimatedWaitSeconds: 12 }),
]

const presetOf = (presets: readonly FeePreset[], id: string): FeePreset =>
    presets.find(candidate => candidate.id === id)!

const pickerProps = (
    selectedId = 'normal',
    presets: readonly FeePreset[] = PRESETS,
): Partial<FeeRowProps> => ({
    presets,
    selectedPreset: presetOf(presets, selectedId),
    canChoosePreset: true,
})

const singleProps = (only: FeePreset): Partial<FeeRowProps> => ({
    presets: [only],
    selectedPreset: only,
    canChoosePreset: false,
})

const rowElement = (props: Partial<FeeRowProps> = {}) => (
    <FeeRow
        scope={SCOPE}
        presets={undefined}
        selectedPreset={undefined}
        canChoosePreset={false}
        isLoading={false}
        onPresetChange={vi.fn()}
        {...props}
    />
)

const renderRow = (props: Partial<FeeRowProps> = {}) =>
    render(rowElement(props))

const isRadioSelected = (id: string): boolean =>
    screen.getByTestId(`fee_preset_${id}-radio`).childElementCount > 0

const showSourceAmountAsFiat = () =>
    vi
        .mocked(PreferredAmount)
        .mockImplementation(({ testID, ...props }) => (
            <PWText testID={testID}>
                {'sourceAmount' in props
                    ? props.sourceAmount?.toString()
                    : undefined}
            </PWText>
        ))

// A second press on the toggle inside 500 ms is swallowed by PWTouchableOpacity.
const openSpeeds = () =>
    fireEvent.click(screen.getByTestId('fee_preset_toggle'))

// The global mock stubs formatNumber, which a rate is written with.
const { formatNumber: realFormatNumber } = await vi.importActual<
    typeof import('@perawallet/wallet-core-shared')
>('@perawallet/wallet-core-shared')

describe('FeeRow', () => {
    beforeEach(() => {
        vi.mocked(formatNumber).mockImplementation(realFormatNumber)
        vi.mocked(nativeAssetFor).mockReturnValue(NATIVE_ASSET)
        vi.mocked(PreferredAmount).mockReset()
    })

    describe('with a single preset', () => {
        const flat = singleProps(preset('normal', 1000))

        it('shows the fee in display units with no preset choice', () => {
            renderRow(flat)

            expect(screen.getByTestId(FEE_ROW_TEST_ID)).toBeTruthy()
            expect(screen.getByText(/0\.001/)).toBeTruthy()
            expect(
                screen.queryByTestId(/^fee_(preset_|part_|rate|max)/),
            ).toBeNull()
            expect(screen.queryByTestId('fee_preset_toggle')).toBeNull()
        })

        it('offers no picker when the sender cannot choose between presets', () => {
            renderRow({ ...pickerProps(), canChoosePreset: false })

            expect(screen.queryByTestId('fee_preset_toggle')).toBeNull()
            expect(screen.queryByTestId('fee_preset_slow')).toBeNull()
        })

        it('shows the accessory beside the fee', () => {
            renderRow({ ...flat, accessory: <PWText>extra</PWText> })

            expect(screen.getAllByText('extra')).toHaveLength(1)
        })

        it('hides the amount while the fee loads', () => {
            renderRow({ ...flat, isLoading: true })

            expect(screen.getByTestId(FEE_ROW_TEST_ID)).toBeTruthy()
            expect(screen.queryByText(/0\.001/)).toBeNull()
        })

        it.each([true, false])(
            'keeps the single row with no amount while there is no preset, loading %s',
            isLoading => {
                renderRow({ isLoading })

                expect(screen.getByTestId(FEE_ROW_TEST_ID)).toBeTruthy()
                expect(screen.queryByText(/\d/)).toBeNull()
                expect(screen.queryByTestId(/^fee_/)).toBeNull()
            },
        )

        it('names no preset on the maximum fee, which is not a choice', () => {
            renderRow(singleProps(preset('normal', 2000, { maxAmount: 3000 })))

            expect(screen.getByText('send_funds.fee.max_fee')).toBeTruthy()
            expect(screen.getByTestId('fee_preset_max').textContent).toMatch(
                /0\.003/,
            )
            expect(screen.getByTestId('fee_max_info')).toBeTruthy()
        })

        it('shows the rate of a preset the sender cannot choose', () => {
            renderRow(
                singleProps({
                    ...preset('normal', 1000),
                    rate: { value: new Decimal(2.5), unit: 'sat/vB' },
                }),
            )

            expect(screen.getByTestId('fee_rate').textContent).toContain(
                '2.5 sat/vB',
            )
            expect(screen.queryByTestId('fee_preset_toggle')).toBeNull()
        })

        it('lists what the fee is made of, such as a priority fee on top of the base fee', () => {
            const withParts: FeePreset = {
                ...preset('normal', 7000),
                parts: [
                    {
                        label: { key: i18nKey('fee.part.base') },
                        amount: new Decimal(5000),
                    },
                    {
                        label: { key: i18nKey('fee.part.priority') },
                        amount: new Decimal(2000),
                    },
                ],
            }

            renderRow(singleProps(withParts))

            const base = screen.getByTestId('fee_part_0').textContent
            const priority = screen.getByTestId('fee_part_1').textContent
            expect(base).toContain('fee.part.base')
            expect(base).toContain('0.005')
            expect(priority).toContain('fee.part.priority')
            expect(priority).toContain('0.002')
            expect(screen.queryByTestId('fee_preset_toggle')).toBeNull()
            expect(screen.queryByTestId('fee_preset_max')).toBeNull()
            expect(screen.queryByTestId('fee_rate')).toBeNull()
        })
    })

    describe('with presets the sender picks between', () => {
        it('shows the selected speed and its fee closed, with no speed list', () => {
            renderRow(pickerProps())

            const toggle = screen.getByTestId('fee_preset_toggle')
            expect(toggle.textContent).toContain('send_funds.fee.normal')
            expect(
                screen.getByTestId('fee_preset_selected_amount').textContent,
            ).toMatch(/0\.002 TKN$/)
            expect(screen.queryByTestId('fee_preset_slow')).toBeNull()
            expect(screen.getByTestId('fee_preset_max')).toBeTruthy()
            expect(screen.getByTestId('fee_max_info')).toBeTruthy()
            expect(toggle.getAttribute('aria-expanded')).toBe('false')
        })

        it('names a speed chosen earlier when it renders closed', () => {
            renderRow(pickerProps('fast'))

            expect(
                screen.getByTestId('fee_preset_selected_label').textContent,
            ).toBe('send_funds.fee.fast')
            expect(
                screen.getByTestId('fee_preset_selected_amount').textContent,
            ).toMatch(/0\.005/)
        })

        it('opens the list when the fee is pressed', () => {
            renderRow(pickerProps())

            openSpeeds()

            for (const preset of ['slow', 'normal', 'fast']) {
                expect(screen.getByTestId(`fee_preset_${preset}`)).toBeTruthy()
            }
            expect(
                screen
                    .getByTestId('fee_preset_toggle')
                    .getAttribute('aria-expanded'),
            ).toBe('true')
        })

        it('lists slow, normal and fast in that order with their amounts', () => {
            renderRow(pickerProps())
            openSpeeds()

            const presetIds = screen
                .getAllByTestId(/^fee_preset_(slow|normal|fast)$/)
                .map(element => element.getAttribute('data-testid'))
            expect(presetIds).toEqual([
                'fee_preset_slow',
                'fee_preset_normal',
                'fee_preset_fast',
            ])
            expect(screen.getByText('send_funds.fee.slow')).toBeTruthy()
            expect(screen.getByText('send_funds.fee.fast')).toBeTruthy()
            expect(
                screen.getByTestId('fee_preset_slow_amount').textContent,
            ).toMatch(/0\.001(?!5)/)
            expect(
                screen.getByTestId('fee_preset_fast_amount').textContent,
            ).toMatch(/0\.005/)
            expect(
                within(screen.getByTestId('fee_preset_normal')).getByText(
                    'send_funds.fee.normal',
                ),
            ).toBeTruthy()
        })

        it("shows each preset's expected wait", () => {
            renderRow(pickerProps())
            openSpeeds()

            expect(screen.getByTestId('fee_preset_slow_wait').textContent).toBe(
                'send_funds.fee.wait_minutes {"minutes":2}',
            )
            expect(
                screen.getByTestId('fee_preset_normal_wait').textContent,
            ).toBe('send_funds.fee.wait_seconds {"seconds":36}')
        })

        it('writes the unit after each amount, apart from the tier label', () => {
            renderRow(pickerProps())
            openSpeeds()

            // The shared-package stub of formatCurrency prefixes the currency
            // itself, so only the trailing unit is this component's doing.
            const amount = screen.getByTestId(
                'fee_preset_slow_amount',
            ).textContent
            expect(amount).toMatch(/0\.001 TKN$/)
            expect(amount).not.toContain('send_funds.fee.slow')
        })

        it('wraps the fee amounts instead of cutting them to one line', () => {
            renderRow(pickerProps())
            openSpeeds()

            for (const testID of [
                'fee_preset_selected_amount',
                'fee_preset_fast_amount',
                'fee_preset_max',
            ]) {
                expect(
                    screen.getByTestId(testID).getAttribute('numberoflines'),
                ).toBeNull()
            }
        })

        it('prices every preset and the maximum fee in the preferred currency', () => {
            showSourceAmountAsFiat()
            renderRow(pickerProps('normal'))
            openSpeeds()

            const fiat = (testID: string) =>
                screen.getByTestId(testID).textContent
            expect(fiat('fee_preset_selected_amount_fiat')).toBe('0.002')
            expect(fiat('fee_preset_slow_amount_fiat')).toBe('0.001')
            expect(fiat('fee_preset_normal_amount_fiat')).toBe('0.002')
            expect(fiat('fee_preset_fast_amount_fiat')).toBe('0.005')
            expect(fiat('fee_preset_max_fiat')).toBe('0.003')
            expect(vi.mocked(PreferredAmount).mock.calls[0][0]).toMatchObject({
                sourceAssetId: 'native',
                scope: SCOPE,
                density: 'compact',
            })
        })

        it('names the selected preset on the maximum fee and explains it', () => {
            renderRow(pickerProps('fast'))

            expect(
                screen.getByText(
                    'send_funds.fee.max_fee_for_preset {"preset":"send_funds.fee.fast"}',
                ),
            ).toBeTruthy()
            expect(screen.getByTestId('fee_max_info')).toBeTruthy()
            expect(screen.getByText('send_funds.fee.max_fee_info')).toBeTruthy()
        })

        it('marks only the selected preset', () => {
            renderRow(pickerProps('normal'))
            openSpeeds()

            expect(isRadioSelected('normal')).toBe(true)
            expect(isRadioSelected('slow')).toBe(false)
            expect(isRadioSelected('fast')).toBe(false)
        })

        it('reports the pressed speed and closes the list', () => {
            const onPresetChange = vi.fn()
            renderRow({ ...pickerProps(), onPresetChange })
            openSpeeds()

            fireEvent.click(screen.getByTestId('fee_preset_fast'))

            expect(onPresetChange).toHaveBeenCalledTimes(1)
            expect(onPresetChange).toHaveBeenCalledWith('fast')
            expect(screen.queryByTestId('fee_preset_slow')).toBeNull()
        })

        it('keeps the list open and re-prices it when the presets update', () => {
            const { rerender } = renderRow(pickerProps())
            openSpeeds()

            const repriced = PRESETS.map(current =>
                current.id === 'normal'
                    ? preset('normal', 2500, {
                          maxAmount: 3500,
                          estimatedWaitSeconds: 36,
                      })
                    : current,
            )
            rerender(rowElement(pickerProps('normal', repriced)))

            expect(screen.getByTestId('fee_preset_slow')).toBeTruthy()
            expect(
                screen.getByTestId('fee_preset_selected_amount').textContent,
            ).toMatch(/0\.0025/)
            expect(
                screen.getByTestId('fee_preset_normal_amount').textContent,
            ).toMatch(/0\.0025/)
            expect(screen.getByTestId('fee_preset_max').textContent).toMatch(
                /0\.0035/,
            )
        })

        it("shows the selected preset's maximum fee", () => {
            const { rerender } = renderRow(pickerProps('normal'))
            expect(screen.getByTestId('fee_preset_max').textContent).toMatch(
                /0\.003/,
            )

            rerender(rowElement(pickerProps('fast')))

            expect(screen.getByTestId('fee_preset_max').textContent).toMatch(
                /0\.008/,
            )
        })

        it('keeps presets with equal amounts individually selectable', () => {
            const onPresetChange = vi.fn()
            const normal = presetOf(PRESETS, 'normal')
            const twins = [{ ...normal, id: 'slow' }, normal]
            renderRow({ ...pickerProps('slow', twins), onPresetChange })
            openSpeeds()

            expect(isRadioSelected('slow')).toBe(true)
            expect(isRadioSelected('normal')).toBe(false)

            fireEvent.click(screen.getByTestId('fee_preset_normal'))

            expect(onPresetChange).toHaveBeenCalledWith('normal')
        })

        it('shows no wait, rate, part or maximum line a preset does not describe', () => {
            const bare = [preset('slow', 1000), preset('fast', 5000)]
            renderRow(pickerProps('slow', bare))
            openSpeeds()

            expect(screen.queryByTestId(/_wait$|_rate$|^fee_part_/)).toBeNull()
            expect(screen.queryByTestId('fee_rate')).toBeNull()
            expect(screen.queryByTestId('fee_preset_max')).toBeNull()
            expect(screen.queryByTestId('fee_max_info')).toBeNull()
        })

        it('keeps the accessory when the preset has no maximum fee', () => {
            const bare = [preset('slow', 1000), preset('fast', 5000)]

            renderRow({
                ...pickerProps('slow', bare),
                accessory: <PWText>extra</PWText>,
            })

            expect(screen.getByText('extra')).toBeTruthy()
        })

        it('shows size-rate presets with their rate and no maximum fee', () => {
            const rated = ['slow', 'normal', 'fast'].map((id, index) => ({
                ...preset(id, 1000 * (index + 1), {
                    estimatedWaitSeconds: 600,
                }),
                rate: { value: new Decimal(index + 1.5), unit: 'sat/vB' },
            }))
            renderRow(pickerProps('normal', rated))

            expect(screen.getByTestId('fee_rate').textContent).toContain(
                '2.5 sat/vB',
            )

            openSpeeds()

            expect(screen.getByTestId('fee_preset_slow_rate').textContent).toBe(
                '1.5 sat/vB',
            )
            expect(screen.getByTestId('fee_preset_fast_rate').textContent).toBe(
                '3.5 sat/vB',
            )
            expect(screen.queryByTestId('fee_preset_max')).toBeNull()
        })

        it.each([
            ['layer2chain', 'send_funds.fee.max_fee_info_l1'],
            ['testchain', 'send_funds.fee.max_fee_info'],
        ])('explains the maximum fee on %s', (chainId, info) => {
            renderRow({
                ...pickerProps(),
                scope: { ...SCOPE, chainId: chainId as ChainId },
            })

            expect(screen.getByText(info)).toBeTruthy()
        })
    })
})
