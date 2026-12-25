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

import { fireEvent, render, screen, waitFor } from '@test-utils/render'
import { describe, it, expect, vi } from 'vitest'
import { PWText } from '@components/core'
import { AddressReuseGuardProvider } from '@components/AddressReuseGuard'
import { CopyableText } from '../CopyableText'

const mockCopyToClipboard = vi.fn()

vi.mock('@hooks/useClipboard', () => ({
    useClipboard: () => ({ copyToClipboard: mockCopyToClipboard }),
}))

describe('CopyableText', () => {
    it.each([
        [
            'the translated hint by default',
            undefined,
            'common.long_press_to_copy',
        ],
        ['a hint the caller gives', 'Copies the ID', 'Copies the ID'],
    ])('tells screen readers %s', (_case, accessibilityHint, expected) => {
        render(
            <CopyableText
                copyValue='12345'
                accessibilityHint={accessibilityHint}
                testID='copyable'
            >
                <PWText>Asset 12345</PWText>
            </CopyableText>,
        )

        expect(
            screen.getByTestId('copyable').getAttribute('accessibilityhint'),
        ).toBe(expected)
    })

    it('copies the value with its toast options on a long press and still calls onLongPress', async () => {
        const onLongPress = vi.fn()
        render(
            <CopyableText
                copyValue='12345'
                copyOptions={{ title: 'Asset ID copied' }}
                onLongPress={onLongPress}
                testID='copyable'
            >
                <PWText>Asset 12345</PWText>
            </CopyableText>,
        )

        fireEvent.contextMenu(screen.getByTestId('copyable'))

        await waitFor(() =>
            expect(mockCopyToClipboard).toHaveBeenCalledWith('12345', {
                title: 'Asset ID copied',
            }),
        )
        expect(onLongPress).toHaveBeenCalledOnce()
    })

    it.each([
        ['allowed', true],
        ['refused', false],
    ])('copies on long-press only when reuse is %s', async (_, isAllowed) => {
        const confirmReuse = vi.fn().mockResolvedValue(isAllowed)
        render(
            <AddressReuseGuardProvider guard={{ confirmReuse }}>
                <CopyableText
                    copyValue='ADDR'
                    testID='copyable'
                >
                    <PWText>ADDR</PWText>
                </CopyableText>
            </AddressReuseGuardProvider>,
        )

        fireEvent.contextMenu(screen.getByTestId('copyable'))

        await waitFor(() => expect(confirmReuse).toHaveBeenCalledWith('ADDR'))
        await waitFor(() =>
            expect(mockCopyToClipboard).toHaveBeenCalledTimes(
                isAllowed ? 1 : 0,
            ),
        )
    })
})
