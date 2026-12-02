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
