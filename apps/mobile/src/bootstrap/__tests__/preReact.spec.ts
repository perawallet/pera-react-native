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

// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
    const calls: string[] = []
    const record = (name: string) =>
        vi.fn(() => {
            calls.push(name)
        })
    return {
        calls,
        registerAppBottomSheets: record('registerAppBottomSheets'),
        registerLocaleTour: record('registerLocaleTour'),
        hardwareWalletRegistry: {},
        registerHardwareWalletTransports: record(
            'registerHardwareWalletTransports',
        ),
        registerChainAdapters: record('registerChainAdapters'),
        initNetworkStatus: vi.fn(() => {
            calls.push('initNetworkStatus')
            return Promise.resolve()
        }),
        initDecimalConfig: record('initDecimalConfig'),
        setDeviceSecretProvider: vi.fn(),
        readDeviceSecretHeader: vi.fn(),
        setDeviceReplacedHandler: vi.fn(),
        clearReplacedDevice: vi.fn(),
        syncAnalyticsConsent: record('syncAnalyticsConsent'),
        setLateResultsAllowed: () => undefined,
        preventAutoHideAsync: vi.fn(() => {
            calls.push('preventAutoHideAsync')
            return Promise.resolve(true)
        }),
        Platform: { OS: 'ios' },
    }
})

vi.mock('react-native', () => ({ Platform: mocks.Platform }))
vi.mock('../bottom-sheet-registrations', () => ({
    registerAppBottomSheets: mocks.registerAppBottomSheets,
}))
vi.mock('@modules/locale-tour/register', () => ({
    registerLocaleTour: mocks.registerLocaleTour,
}))
vi.mock('../hardware-wallet-transports', () => ({
    registerHardwareWalletTransports: mocks.registerHardwareWalletTransports,
}))
vi.mock('../chain-adapters', () => ({
    registerChainAdapters: mocks.registerChainAdapters,
}))
vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        hardwareWalletRegistry: mocks.hardwareWalletRegistry,
    }),
}))
vi.mock('@perawallet/wallet-core-device', () => ({
    readDeviceSecretHeader: mocks.readDeviceSecretHeader,
    setDeviceReplacedHandler: mocks.setDeviceReplacedHandler,
    setLateResultsAllowed: mocks.setLateResultsAllowed,
}))
vi.mock('@perawallet/wallet-core-settings', () => ({
    syncAnalyticsConsent: mocks.syncAnalyticsConsent,
}))
vi.mock('@modules/network', () => ({
    initNetworkStatus: mocks.initNetworkStatus,
}))
vi.mock('@perawallet/wallet-core-shared', () => ({
    initDecimalConfig: mocks.initDecimalConfig,
    setDeviceSecretProvider: mocks.setDeviceSecretProvider,
}))
vi.mock('../clear-replaced-device', () => ({
    clearReplacedDevice: mocks.clearReplacedDevice,
}))
vi.mock('expo-splash-screen', () => ({
    preventAutoHideAsync: mocks.preventAutoHideAsync,
}))

import { initRuntime } from '../preReact'

describe('initRuntime (native)', () => {
    beforeEach(() => {
        mocks.calls.length = 0
        vi.clearAllMocks()
        mocks.Platform.OS = 'ios'
    })

    it('has no effect until called, so the entry decides when startup runs', () => {
        expect(mocks.calls).toEqual([])
    })

    it('registers sheets, the tour, hardware-wallet transports and chain adapters, seeds network status, configures Decimal, gates analytics on consent and holds the splash', () => {
        initRuntime()

        expect(mocks.calls).toEqual([
            'registerAppBottomSheets',
            'registerLocaleTour',
            'registerHardwareWalletTransports',
            'registerChainAdapters',
            'initNetworkStatus',
            'initDecimalConfig',
            'syncAnalyticsConsent',
            'preventAutoHideAsync',
        ])
        expect(mocks.syncAnalyticsConsent).toHaveBeenCalledWith(
            mocks.setLateResultsAllowed,
        )
        expect(mocks.registerHardwareWalletTransports).toHaveBeenCalledWith(
            mocks.hardwareWalletRegistry,
        )
    })

    it('clears the marks of a replaced device', () => {
        initRuntime()

        expect(mocks.setDeviceReplacedHandler).toHaveBeenCalledExactlyOnceWith(
            mocks.clearReplacedDevice,
        )
    })

    it('lets requests read the device secret', () => {
        initRuntime()

        expect(mocks.setDeviceSecretProvider).toHaveBeenCalledExactlyOnceWith(
            mocks.readDeviceSecretHeader,
        )
    })

    it('lets Android lift the splash at the first content instead of holding it', () => {
        mocks.Platform.OS = 'android'

        initRuntime()

        expect(mocks.preventAutoHideAsync).not.toHaveBeenCalled()
    })
})
