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

import React, {
    forwardRef,
    useContext,
    useImperativeHandle,
    useRef,
} from 'react'
import { StyleSheet } from 'react-native'
import {
    FlashList,
    type FlashListProps,
    type FlashListRef,
} from '@shopify/flash-list'
import { useBottomSheetScrollableCreator } from '@gorhom/bottom-sheet'

import { PWInBottomSheetContext } from '../PWBottomSheet/inSheetContext'
import { useScrollEndGap } from '../PWScreen/useScrollEndGap'
import { useStyles } from './styles'
import { useSyncPauseOnInteraction } from './useSyncPauseOnInteraction'
import { ListSeparator } from './ListSeparator'
import { CardSeparator } from './CardSeparator'

export type PWFlatListRef = {
    scrollToOffset: (params: { offset: number; animated?: boolean }) => void
    scrollToIndex: (params: {
        index: number
        animated?: boolean
        viewOffset?: number
        viewPosition?: number
    }) => void
    scrollToEnd: (options?: { animated?: boolean }) => void
}

export type PWFlatListProps<T> = FlashListProps<T> & {
    inBottomSheet?: boolean
    cardLayout?: boolean
    /**
     * Holds background sync off the JS thread while this list is being scrolled.
     *
     * Worth setting on any list long enough to be flung through: a sync tick
     * writes to SQLite per account, and that hitch mid-gesture is far more
     * noticeable than data arriving a moment later. Off by default — on a short
     * list there is nothing to protect, and pausing sync for no reason only
     * makes it staler.
     */
    pauseSyncOnInteraction?: boolean
    /** False when something rendered below the list, such as a button row,
     * already clears the home indicator. */
    hasBottomInset?: boolean
}

/**
 * In dp. FlashList mounts every row within twice this distance beyond the
 * viewport: most of it ahead of the scroll, all of it below at the top of the
 * list. So 400 keeps about 11 rows of 72dp mounted off screen. Its own default
 * of 250 leaves blank space on a fast fling; a larger value slows down the first
 * mount and every data change.
 */
const DEFAULT_DRAW_DISTANCE = 400

export const PWFlatList = forwardRef<PWFlatListRef, PWFlatListProps<unknown>>(
    (
        {
            inBottomSheet,
            cardLayout,
            pauseSyncOnInteraction = false,
            hasBottomInset = true,
            ItemSeparatorComponent,
            contentContainerStyle,
            showsVerticalScrollIndicator = false,
            showsHorizontalScrollIndicator = false,
            drawDistance = DEFAULT_DRAW_DISTANCE,
            // RN's default ('never') makes the first tap dismiss the keyboard
            // instead of hitting the row; 'handled' lets the row receive it.
            keyboardShouldPersistTaps = 'handled',
            ...props
        },
        ref,
    ) => {
        const innerRef = useRef<FlashListRef<unknown>>(null)
        const BottomSheetScrollable = useBottomSheetScrollableCreator()

        // Auto-detect a surrounding sheet: a missing flag silently breaks
        // scrolling, so the gesture can't cooperate with the sheet pan.
        const isInSheet = useContext(PWInBottomSheetContext)
        const isInBottomSheet = inBottomSheet ?? isInSheet
        const endGap = useScrollEndGap({
            isInSheet: isInBottomSheet,
            hasBottomInset,
        })
        const styles = useStyles({ endGap })

        useImperativeHandle(ref, () => ({
            scrollToOffset: params => innerRef.current?.scrollToOffset(params),
            scrollToIndex: params => {
                void innerRef.current?.scrollToIndex(params)
            },
            scrollToEnd: options => innerRef.current?.scrollToEnd(options),
        }))

        const isHorizontal = props.horizontal === true
        const fillEmpty =
            (props.data?.length ?? 0) === 0 && props.ListEmptyComponent != null
        const isVerticalList = !isHorizontal && !fillEmpty

        const defaultSeparator = cardLayout ? CardSeparator : ListSeparator
        const resolvedSeparator =
            !isHorizontal && ItemSeparatorComponent === undefined
                ? defaultSeparator
                : ItemSeparatorComponent

        // Wraps the caller's own scroll handlers rather than replacing them.
        const syncPauseHandlers = useSyncPauseOnInteraction(
            pauseSyncOnInteraction,
            {
                onScrollBeginDrag: props.onScrollBeginDrag,
                onScrollEndDrag: props.onScrollEndDrag,
                onMomentumScrollBegin: props.onMomentumScrollBegin,
                onMomentumScrollEnd: props.onMomentumScrollEnd,
            },
        )

        const flashProps: FlashListProps<unknown> = {
            ...props,
            ...syncPauseHandlers,
            showsVerticalScrollIndicator,
            showsHorizontalScrollIndicator,
            drawDistance,
            keyboardShouldPersistTaps,
            ItemSeparatorComponent: resolvedSeparator,
            contentContainerStyle: StyleSheet.flatten([
                isVerticalList && styles.content,
                isVerticalList && !isInBottomSheet && styles.endGap,
                fillEmpty && styles.fillEmpty,
                contentContainerStyle,
                // In a sheet the home-indicator inset isn't optional: it wins
                // over caller padding.
                isVerticalList && isInBottomSheet && styles.endGap,
            ]),
        }

        if (isInBottomSheet) {
            return (
                <FlashList
                    {...flashProps}
                    ref={innerRef}
                    renderScrollComponent={BottomSheetScrollable}
                />
            )
        }

        return (
            <FlashList
                {...flashProps}
                ref={innerRef}
            />
        )
    },
) as <T>(
    props: PWFlatListProps<T> & React.RefAttributes<PWFlatListRef>,
) => React.ReactNode
