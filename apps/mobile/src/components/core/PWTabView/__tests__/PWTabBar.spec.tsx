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

import { act, render, fireEvent } from '@test-utils/render'
import { describe, it, expect, vi } from 'vitest'
import { PWText } from '@components/core/PWText'
import { PWTabBar } from '../PWTabBar'
import { Animated, View, type LayoutChangeEvent } from 'react-native'

const mockHaptics = vi.hoisted(() => ({ selection: vi.fn() }))

vi.mock('@hooks/useHaptics', () => ({
    useHaptics: () => mockHaptics,
}))

describe('PWTabBar', () => {
    const mockNavigation = {
        navigate: vi.fn(),
        emit: vi.fn().mockReturnValue({ defaultPrevented: false }),
    }

    const mockState = {
        index: 0,
        routes: [
            { key: 'first', name: 'FirstTab' },
            { key: 'second', name: 'SecondTab' },
        ],
    }

    const mockDescriptors = {
        first: {
            options: { tabBarLabel: 'First Tab' },
        },
        second: {
            options: { title: 'Second Tab' },
        },
    }

    const mockPosition = new Animated.Value(0)

    it('renders all tabs with correct labels', () => {
        const { getAllByText } = render(
            <PWTabBar
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                state={mockState as any}
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                descriptors={mockDescriptors as any}
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                navigation={mockNavigation as any}
                position={mockPosition}
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                layout={{ width: 300, height: 50 } as any}
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                jumpTo={vi.fn() as any}
            />,
        )

        expect(getAllByText('First Tab')[0]).toBeTruthy()
        expect(getAllByText('Second Tab')[0]).toBeTruthy()
    })

    it('handles tab press', () => {
        const { getAllByText } = render(
            <PWTabBar
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                state={mockState as any}
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                descriptors={mockDescriptors as any}
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                navigation={mockNavigation as any}
                position={mockPosition}
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                layout={{ width: 300, height: 50 } as any}
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                jumpTo={vi.fn() as any}
            />,
        )

        fireEvent.click(getAllByText('Second Tab')[0])

        expect(mockNavigation.emit).toHaveBeenCalledWith({
            type: 'tabPress',
            target: 'second',
            canPreventDefault: true,
        })
        expect(mockNavigation.navigate).toHaveBeenCalledWith('SecondTab')
    })

    it('plays the selection haptic for an unfocused tab only', () => {
        mockHaptics.selection.mockClear()
        const { getAllByText } = render(
            <PWTabBar
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                state={mockState as any}
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                descriptors={mockDescriptors as any}
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                navigation={mockNavigation as any}
                position={mockPosition}
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                layout={{ width: 300, height: 50 } as any}
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                jumpTo={vi.fn() as any}
            />,
        )

        fireEvent.click(getAllByText('First Tab')[0])
        expect(mockHaptics.selection).not.toHaveBeenCalled()

        fireEvent.click(getAllByText('Second Tab')[0])
        expect(mockHaptics.selection).toHaveBeenCalledTimes(1)
    })

    const [firstRoute, secondRoute] = mockState.routes

    const buildTabBar = (
        routes: typeof mockState.routes,
        position: Animated.Value,
        descriptors: object = mockDescriptors,
    ) => (
        <PWTabBar
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            state={{ index: 0, routes } as any}
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            descriptors={descriptors as any}
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            navigation={mockNavigation as any}
            position={position}
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            layout={{ width: 300, height: 50 } as any}
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            jumpTo={vi.fn() as any}
        />
    )

    // jsdom never fires layout, so the mocked View's handler is called directly.
    const layOutTabBar = (width: number) => {
        const onLayout = vi
            .mocked(View)
            .mock.calls.map(([props]) => props.onLayout)
            .filter(Boolean)
            .at(-1)

        act(() => {
            onLayout!({
                nativeEvent: { layout: { width } },
            } as LayoutChangeEvent)
        })
    }

    it('renders nothing and builds no interpolation for a single tab', () => {
        const position = new Animated.Value(0)

        const { queryByTestId } = render(buildTabBar([firstRoute], position))

        expect(queryByTestId('tab_firsttab')).toBeNull()
        expect(position.interpolate).not.toHaveBeenCalled()
    })

    it('spans two tabs with the indicator, labels and badge', () => {
        const position = new Animated.Value(0)
        const descriptors = {
            ...mockDescriptors,
            second: {
                options: {
                    title: 'Second Tab',
                    tabBarBadge: () => <PWText>New</PWText>,
                },
            },
        }

        const { getAllByText } = render(
            buildTabBar(mockState.routes, position, descriptors),
        )
        layOutTabBar(300)

        expect(position.interpolate).toHaveBeenCalledWith({
            inputRange: [0, 1],
            outputRange: [0, 150],
        })
        expect(position.interpolate).toHaveBeenCalledWith({
            inputRange: [0, 1],
            outputRange: [1, 0],
        })
        expect(position.interpolate).toHaveBeenCalledWith({
            inputRange: [0, 1],
            outputRange: [0, 1],
        })
        expect(getAllByText('New')).toHaveLength(2)
    })

    it('survives going from one tab to two and back', () => {
        mockHaptics.selection.mockClear()
        mockNavigation.emit.mockClear()
        mockNavigation.navigate.mockClear()
        const position = new Animated.Value(0)

        const { rerender, getByTestId, queryByTestId } = render(
            buildTabBar([firstRoute], position),
        )
        rerender(buildTabBar([firstRoute, secondRoute], position))
        fireEvent.click(getByTestId('tab_secondtab'))
        rerender(buildTabBar([firstRoute], position))

        expect(mockNavigation.emit).toHaveBeenCalledWith({
            type: 'tabPress',
            target: 'second',
            canPreventDefault: true,
        })
        expect(mockHaptics.selection).toHaveBeenCalledTimes(1)
        expect(mockNavigation.navigate).toHaveBeenCalledWith('SecondTab')
        expect(queryByTestId('tab_firsttab')).toBeNull()
        expect(queryByTestId('tab_secondtab')).toBeNull()

        const { calls } = vi.mocked(position.interpolate).mock
        expect(calls.length).toBeGreaterThan(0)
        for (const [{ inputRange, outputRange }] of calls) {
            expect(inputRange.length).toBeGreaterThanOrEqual(2)
            expect(outputRange.length).toBeGreaterThanOrEqual(2)
        }
    })
})
