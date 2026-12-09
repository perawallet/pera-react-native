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

import { vi } from 'vitest'

vi.mock('react-native-safe-area-context', () => {
    const React = require('react')
    const inset = { top: 0, right: 0, bottom: 0, left: 0 }
    const frame = { x: 0, y: 0, width: 375, height: 812 }
    // SafeAreaInsetsContext is consumed by @react-navigation/elements and
    // other libraries that opt into the real React Context API rather than
    // calling useSafeAreaInsets(). Provide a real Context so those callers
    // resolve cleanly.
    const SafeAreaInsetsContext = React.createContext(inset)
    const SafeAreaFrameContext = React.createContext(frame)
    return {
        SafeAreaProvider: vi
            .fn()
            .mockImplementation(({ children }) => children),
        SafeAreaConsumer: vi
            .fn()
            .mockImplementation(({ children }) => children(inset)),
        SafeAreaView: vi.fn().mockImplementation(({ children }) => children),
        useSafeAreaInsets: vi.fn().mockImplementation(() => inset),
        useSafeAreaFrame: vi.fn().mockImplementation(() => frame),
        SafeAreaInsetsContext,
        SafeAreaFrameContext,
        initialWindowMetrics: { insets: inset, frame },
    }
})

vi.mock('react-native-svg', () => {
    const React = require('react')
    return {
        default: (props: any) =>
            React.createElement('svg', props, props.children),
        SvgXml: ({ xml }: any) =>
            React.createElement('svg', {
                'data-testid': 'svg-xml',
                'data-xml': xml,
            }),
    }
})

vi.mock('react-native-qrcode-svg', () => {
    const React = require('react')
    return {
        default: (props: any) =>
            React.createElement('svg', {
                'data-testid': 'QRCode',
                'data-value': props.value,
                'data-color': props.color,
                'data-background': props.backgroundColor,
            }),
    }
})

// Only the sheet surface the kit uses: present/dismiss drive an open flag, and
// onDismiss fires after a presented modal closes, as gorhom does. The
// close affordances are exposed as data attributes for the kit's specs.
vi.mock('@gorhom/bottom-sheet', () => {
    const React = require('react')
    const BottomSheetModal = React.forwardRef(
        (
            {
                children,
                onDismiss,
                enablePanDownToClose,
                backdropComponent: Backdrop,
            }: any,
            ref: any,
        ) => {
            const [isOpen, setIsOpen] = React.useState(false)
            const wasOpen = React.useRef(false)
            React.useEffect(() => {
                if (wasOpen.current && !isOpen) onDismiss?.()
                wasOpen.current = isOpen
            }, [isOpen, onDismiss])
            React.useImperativeHandle(ref, () => ({
                present: () => setIsOpen(true),
                dismiss: () => setIsOpen(false),
            }))
            return isOpen
                ? React.createElement(
                      'div',
                      {
                          'data-testid': 'BottomSheetModal',
                          'data-pan-down-to-close':
                              String(enablePanDownToClose),
                      },
                      Backdrop ? React.createElement(Backdrop, {}) : null,
                      children,
                  )
                : null
        },
    )
    const passthrough = ({ children }: any) =>
        React.createElement('div', null, children)
    return {
        BottomSheetModal,
        BottomSheetModalProvider: ({ children }: any) => children,
        BottomSheetBackdrop: ({ pressBehavior }: any) =>
            React.createElement('div', {
                'data-testid': 'BottomSheetBackdrop',
                'data-press-behavior': pressBehavior,
            }),
        BottomSheetView: passthrough,
    }
})

vi.mock('react-native-notifier', () => {
    const React = require('react')
    const MockView = (props: any) =>
        React.createElement('div', props, props.children)
    return {
        NotifierRoot: ({ children }: any) =>
            React.createElement(MockView, {}, children),
        NotifierWrapper: ({ children }: any) =>
            React.createElement(MockView, {}, children),
        Notifier: {
            showNotification: vi.fn(),
            hideNotification: vi.fn(),
        },
    }
})
