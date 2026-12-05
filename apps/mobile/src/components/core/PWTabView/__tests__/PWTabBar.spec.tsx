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

import { render, fireEvent } from '@test-utils/render'
import { describe, it, expect, vi } from 'vitest'
import { PWTabBar } from '../PWTabBar'
import { Animated } from 'react-native'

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

    it('renders a single Holdings tab', async () => {
        // The shared Animated mock does not validate interpolation ranges.
        const { Animated: actualAnimated } =
            await vi.importActual<typeof import('react-native')>('react-native')
        const state = {
            ...mockState,
            routes: [{ key: 'holdings', name: 'Holdings' }],
        }
        const descriptors = { holdings: { options: { title: 'Holdings' } } }
        const { getByTestId } = render(
            <PWTabBar
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                state={state as any}
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                descriptors={descriptors as any}
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                navigation={mockNavigation as any}
                position={new actualAnimated.Value(0)}
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                layout={{ width: 300, height: 50 } as any}
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                jumpTo={vi.fn() as any}
            />,
        )

        expect(getByTestId('tab_holdings')).toBeTruthy()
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
})
