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

import { useMemo } from 'react'
import { LinearGradient, vec } from '@shopify/react-native-skia'
import { Area, CartesianChart, Line, useChartPressState } from 'victory-native'
import { useTheme } from '@rneui/themed'
import { PWButton, PWView } from '@components/core'
import { BaseErrorBoundary } from '@components/BaseErrorBoundary'
import { EmptyState } from '@components/EmptyState'
import { EmptyView } from '@components/EmptyView'
import { IntegrityBlockedView } from '@components/OfflineTolerantView'
import { LoadingView } from '@components/LoadingView'
import { useHaptics } from '@hooks/useHaptics'
import { useLanguage } from '@hooks/useLanguage'
import {
    CHART_ANIMATION_DURATION,
    CHART_LINE_THICKNESS,
    CHART_PRESS_ACTIVE_OFFSET_X,
    CHART_PRESS_FAIL_OFFSET_Y,
} from '@constants/ui'
import { getChartYAxisRange } from '@utils/chart'
import type { Optional, Nullable } from '@perawallet/wallet-core-shared'
import { useBalanceLineChart } from './useBalanceLineChart'
import { ChartPressIndicator } from './ChartPressIndicator'
import { ChartDateLabel } from './ChartDateLabel'
import { useChartPressSelection } from './useChartPressSelection'
import { useStableChartData } from './useStableChartData'
import { useStyles } from './styles'

import type { StyleProp, ViewStyle } from 'react-native'

const AREA_FILL_TOP_OPACITY = '4D' // 30%
const AREA_FILL_BOTTOM_OPACITY = '00'

const CHART_ANIMATION = {
    type: 'timing',
    duration: CHART_ANIMATION_DURATION,
} as const

// Omitting `yAxis` is not enough to hide it: victory gates the X axis on the
// `xAxis` prop but the Y axis on its internally-derived `yAxes` array, which is
// always populated — so the default 25%-black hairline gridlines render either
// way (obvious in light mode, near-invisible in dark). Zero width is the off
// switch; YAxis skips the path when lineWidth <= 0, and tick labels need a
// `font` we never pass. Hoisted so the prop identity stays stable.
const HIDDEN_Y_AXIS = [{ lineWidth: 0 }]

// Shared area line chart for the wealth/asset-balance/asset-price charts, which
// render an identical chart and only differ in how they fetch their series and
// which field of it they plot. Mapping and scrub wiring live here so each
// caller is just its query plus this component.
type BalanceLineChartProps<T> = {
    /** Source series as fetched; undefined while the query has no data. */
    series: Optional<T[]>
    /** Extracts the plotted value from a series item. */
    getValue: (item: T) => number
    /** The item's time, pinned above the marker while scrubbing. */
    getDatetime: (item: T) => Date
    /** Reports the scrub-focused series item, or null when the touch ends. */
    onSelectionChanged: (item: Nullable<T>) => void
    isPending: boolean
    emptyBody: string
    /** When true, render an error state (with retry) instead of the empty copy. */
    isError?: boolean
    /** The failed read is being asked again: the error view stays up, and its Retry button shows it. */
    isRetrying?: boolean
    /** True while the query's fetch is offline-paused (fetchStatus 'paused'). */
    isPaused?: boolean
    /** True when the active network has no Pera backend — renders the
     *  no-retry unavailable surface instead of spinning forever. */
    isUnavailableOnNetwork?: boolean
    /** The failure behind `isError` is an integrity refusal: the web token, not the data, is missing. */
    isIntegrityBlocked?: boolean
    /** Error-state body; falls back to a generic message when omitted. */
    errorBody?: string
    /** Triggers a refetch from the error state's retry button. */
    onRetry?: () => void
    style?: StyleProp<ViewStyle>
}

export const BalanceLineChart = <T,>({
    series,
    getValue,
    getDatetime,
    onSelectionChanged,
    isPending,
    emptyBody,
    isError = false,
    isRetrying = false,
    isPaused = false,
    isUnavailableOnNetwork = false,
    isIntegrityBlocked = false,
    errorBody,
    onRetry,
    style,
}: BalanceLineChartProps<T>) => {
    const { theme } = useTheme()
    const { t } = useLanguage()
    const styles = useStyles()

    const dataPoints = useStableChartData(series, getValue)

    // getChartYAxisRange speaks gifted-charts' idiom, where maxValue is the span
    // above the offset rather than the top of the axis.
    const yDomain = useMemo<[number, number]>(() => {
        const { yAxisOffset, maxValue } = getChartYAxisRange(dataPoints)
        return [yAxisOffset, yAxisOffset + maxValue]
    }, [dataPoints])

    // Only the shared values are used; the hook's JS `isActive` boolean lands a
    // render too late to gate anything on (see ChartPressIndicator).
    const { state: pressState } = useChartPressState({
        x: 0,
        y: { value: 0 },
    })
    const { chartTick } = useHaptics()
    useChartPressSelection(pressState, series, onSelectionChanged, chartTick)

    const { renderState, handleRetry, chartBoundary, handleChartError } =
        useBalanceLineChart({
            points: dataPoints,
            hasData: dataPoints.length > 0,
            isPaused,
            isError,
            isPending,
            isUnavailableOnNetwork,
            onRetry,
        })

    const retryButton = handleRetry ? (
        <PWButton
            variant='link'
            title={t('common.retry.label')}
            onPress={handleRetry}
            isLoading={isRetrying}
            testID='balance-chart-retry'
        />
    ) : undefined

    const renderContent = () => {
        switch (renderState) {
            // A render throw in the chart subtree becomes this chart's error
            // state instead of unmounting the screen; native failures pass through.
            case 'chart': {
                return (
                    <BaseErrorBoundary
                        ref={chartBoundary}
                        t={t}
                        onError={handleChartError}
                        fallback={(_error, reset) => (
                            <EmptyView
                                title={t('common.error.title')}
                                body={t('common.error.body')}
                                button={
                                    <PWButton
                                        variant='link'
                                        title={t('common.retry.label')}
                                        onPress={() => {
                                            reset()
                                            onRetry?.()
                                        }}
                                        testID='balance-chart-retry'
                                    />
                                }
                                shouldTruncateBody={false}
                            />
                        )}
                    >
                        <PWView style={styles.canvas}>
                            <ChartDateLabel
                                pressState={pressState}
                                series={series}
                                getDatetime={getDatetime}
                            />
                            <CartesianChart
                                data={dataPoints}
                                xKey='index'
                                yKeys={['value']}
                                domain={{ y: yDomain }}
                                yAxis={HIDDEN_Y_AXIS}
                                padding={0}
                                domainPadding={0}
                                chartPressState={pressState}
                                // Without an explicit pan config victory applies
                                // activateAfterLongPress(100), i.e. a hold before
                                // the scrub starts — the lag we're removing.
                                chartPressConfig={{
                                    pan: {
                                        activeOffsetX:
                                            CHART_PRESS_ACTIVE_OFFSET_X,
                                        failOffsetY: CHART_PRESS_FAIL_OFFSET_Y,
                                    },
                                }}
                            >
                                {({ points, chartBounds }) => (
                                    <>
                                        <Area
                                            points={points.value}
                                            y0={chartBounds.bottom}
                                            curveType='linear'
                                            animate={CHART_ANIMATION}
                                        >
                                            <LinearGradient
                                                start={vec(0, chartBounds.top)}
                                                end={vec(0, chartBounds.bottom)}
                                                colors={[
                                                    `${theme.colors.chartAreaFill}${AREA_FILL_TOP_OPACITY}`,
                                                    `${theme.colors.chartAreaFill}${AREA_FILL_BOTTOM_OPACITY}`,
                                                ]}
                                            />
                                        </Area>
                                        <Line
                                            points={points.value}
                                            color={theme.colors.positive}
                                            strokeWidth={CHART_LINE_THICKNESS}
                                            curveType='linear'
                                            animate={CHART_ANIMATION}
                                        />
                                        <ChartPressIndicator
                                            pressState={pressState}
                                            top={chartBounds.top}
                                            bottom={chartBounds.bottom}
                                            stripColor={
                                                theme.colors.textGrayLighter
                                            }
                                            dotColor={theme.colors.positive}
                                        />
                                    </>
                                )}
                            </CartesianChart>
                        </PWView>
                    </BaseErrorBoundary>
                )
            }
            // No Pera backend exists for this network, so the query never
            // fires and stays isPending forever — this must be checked ahead
            // of loading/error, and retry is omitted because it can never
            // succeed here.
            case 'unavailable': {
                return (
                    <EmptyView
                        title={t('common.network_unavailable.title')}
                        body={t('common.network_unavailable.body')}
                    />
                )
            }
            // Offline must not masquerade as loading: a paused query reports
            // isPending forever, so it needs its own surface or the spinner
            // never yields and retry is unreachable.
            case 'offline': {
                return (
                    <EmptyView
                        title={t('common.offline_mode')}
                        body={t('common.offline_refresh_body')}
                        button={retryButton}
                        shouldTruncateBody={false}
                    />
                )
            }
            // A failed request must not masquerade as "no history" — show a
            // distinct error state so the user can retry.
            case 'error': {
                if (isIntegrityBlocked) {
                    return (
                        <IntegrityBlockedView
                            onRetry={handleRetry ?? undefined}
                        />
                    )
                }
                return (
                    <EmptyView
                        title={t('common.error.title')}
                        body={errorBody ?? t('common.error.body')}
                        button={retryButton}
                        shouldTruncateBody={false}
                    />
                )
            }
            case 'loading': {
                return (
                    <LoadingView
                        variant='circle'
                        size='lg'
                    />
                )
            }
            case 'empty': {
                return (
                    <EmptyState
                        visual='chart'
                        placement='inline'
                        title={t('common.wealth_chart.empty_title')}
                        body={emptyBody}
                    />
                )
            }
        }
    }

    return (
        <PWView
            style={renderState === 'chart' ? style : [style, styles.message]}
        >
            {renderContent()}
        </PWView>
    )
}
