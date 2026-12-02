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

import React from 'react'
import { act, render } from '@test-utils/render'
import { UISheet } from '../UISheet'

const mocks = vi.hoisted(() => ({
    present: vi.fn(),
    dismiss: vi.fn(),
    // gorhom calls onDismiss once its modal has unmounted.
    onDismiss: undefined as undefined | (() => void),
}))

// Records the imperative calls the real gorhom modal receives.
vi.mock('@gorhom/bottom-sheet', () => {
    const BottomSheetModal = React.forwardRef(
        ({ onDismiss }: { onDismiss: () => void }, ref) => {
            mocks.onDismiss = onDismiss
            React.useImperativeHandle(ref, () => ({
                present: mocks.present,
                dismiss: mocks.dismiss,
            }))
            return null
        },
    )
    return {
        BottomSheetModal,
        BottomSheetBackdrop: () => null,
        BottomSheetView: ({ children }: { children: React.ReactNode }) =>
            children,
    }
})

const sheet = (isOpen: boolean, onClose = vi.fn()) => (
    <UISheet
        isOpen={isOpen}
        onClose={onClose}
    >
        {null}
    </UISheet>
)

describe('UISheet presentation', () => {
    it('never dismisses a sheet that was never presented', () => {
        render(sheet(false))

        expect(mocks.dismiss).not.toHaveBeenCalled()
    })

    it('presents on open and dismisses on close', () => {
        const { rerender } = render(sheet(false))

        rerender(sheet(true))
        rerender(sheet(false))

        expect(mocks.present).toHaveBeenCalledTimes(1)
        expect(mocks.dismiss).toHaveBeenCalledTimes(1)
    })

    it('reopens after the user swiped or tapped it closed', () => {
        const onClose = vi.fn()
        const { rerender } = render(sheet(true, onClose))

        act(() => mocks.onDismiss?.())
        rerender(sheet(false, onClose))

        expect(onClose).toHaveBeenCalledTimes(1)
        expect(mocks.dismiss).not.toHaveBeenCalled()

        rerender(sheet(true, onClose))
        expect(mocks.present).toHaveBeenCalledTimes(2)
    })
})
