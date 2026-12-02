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

import {
    BottomSheetBackdrop,
    BottomSheetModal,
    BottomSheetView,
    type BottomSheetBackdropProps,
} from '@gorhom/bottom-sheet'
import { useCallback, useEffect, useRef, type ReactNode } from 'react'
import { UIText } from '../UIText'
import { useStyles } from './styles'

export type UISheetProps = {
    isOpen: boolean
    onClose: () => void
    title?: string
    // False for a sheet the user must act on: no drag or backdrop close.
    isDismissable?: boolean
    children: ReactNode
}

export const UISheet = ({
    isOpen,
    onClose,
    title,
    isDismissable = true,
    children,
}: UISheetProps) => {
    const styles = useStyles()
    const sheetRef = useRef<BottomSheetModal>(null)
    const wasOpenRef = useRef(false)

    // Only dismiss a sheet that is on screen: gorhom marks one that isn't as
    // dismissing for good, and then drops every later present(). That covers a
    // sheet never presented and one the user already swiped or tapped away.
    useEffect(() => {
        if (isOpen) sheetRef.current?.present()
        else if (wasOpenRef.current) sheetRef.current?.dismiss()
        wasOpenRef.current = isOpen
    }, [isOpen])

    // gorhom has unmounted the modal by the time it reports the dismissal.
    const handleDismiss = useCallback(() => {
        wasOpenRef.current = false
        onClose()
    }, [onClose])

    const renderBackdrop = useCallback(
        (props: BottomSheetBackdropProps) => (
            <BottomSheetBackdrop
                {...props}
                appearsOnIndex={0}
                disappearsOnIndex={-1}
                pressBehavior={isDismissable ? 'close' : 'none'}
            />
        ),
        [isDismissable],
    )

    return (
        <BottomSheetModal
            ref={sheetRef}
            onDismiss={handleDismiss}
            enablePanDownToClose={isDismissable}
            backdropComponent={renderBackdrop}
            backgroundStyle={styles.background}
            handleIndicatorStyle={styles.handle}
        >
            <BottomSheetView style={styles.content}>
                {title ? <UIText variant='heading'>{title}</UIText> : null}
                {children}
            </BottomSheetView>
        </BottomSheetModal>
    )
}
