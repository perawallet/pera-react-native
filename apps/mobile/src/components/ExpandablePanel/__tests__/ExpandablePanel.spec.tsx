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

import { render, screen } from '@test-utils/render'
import { describe, it, expect, vi } from 'vitest'
import { ExpandablePanel } from '../ExpandablePanel'
import { Text } from 'react-native'
import type { PWViewProps } from '@components/core'
import { useIsInHiddenContainer } from '@hooks/useIsAnimationVisible'

const viewProps = vi.hoisted(() => [] as PWViewProps[])
// The test renderer drops `collapsable`, so read it off the props.
vi.mock('@components/core', async importOriginal => {
    const actual = await importOriginal<typeof import('@components/core')>()
    return {
        ...actual,
        PWView: (props: PWViewProps) => {
            viewProps.push(props)
            return <actual.PWView {...props} />
        },
    }
})

const HiddenProbe = () => (
    <Text>{useIsInHiddenContainer() ? 'hidden' : 'shown'}</Text>
)

describe('ExpandablePanel', () => {
    // lanekeep-ignore-next-line pera/no-primitive-retest reason: the one smoke test for a component with no other case
    it('renders children', () => {
        render(
            <ExpandablePanel isExpanded={true}>
                <Text>Panel Content</Text>
            </ExpandablePanel>,
        )
        expect(screen.getByText('Panel Content')).toBeTruthy()
    })

    it('marks its content hidden while collapsed so animations inside pause', () => {
        const { rerender } = render(
            <ExpandablePanel isExpanded={false}>
                <HiddenProbe />
            </ExpandablePanel>,
        )
        expect(screen.getByText('hidden')).toBeTruthy()

        rerender(
            <ExpandablePanel isExpanded={true}>
                <HiddenProbe />
            </ExpandablePanel>,
        )
        expect(screen.getByText('shown')).toBeTruthy()
    })

    it('keeps its native view across expanding, so Android never reparents the content mid-commit', () => {
        viewProps.length = 0
        const { rerender } = render(
            <ExpandablePanel isExpanded={false}>
                <Text>Panel Content</Text>
            </ExpandablePanel>,
        )
        rerender(
            <ExpandablePanel isExpanded={true}>
                <Text>Panel Content</Text>
            </ExpandablePanel>,
        )

        const toggled = viewProps.filter(props => props.pointerEvents)
        expect(toggled.map(props => props.pointerEvents)).toEqual(
            expect.arrayContaining(['none', 'auto']),
        )
        expect(toggled.every(props => props.collapsable === false)).toBe(true)
    })
})
