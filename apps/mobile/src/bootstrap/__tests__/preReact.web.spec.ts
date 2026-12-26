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

import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
    const calls: string[] = []
    const record = (name: string) =>
        vi.fn(() => {
            calls.push(name)
        })
    return {
        calls,
        initDecimalConfig: record('initDecimalConfig'),
        setDeviceSecretProvider: vi.fn(),
        readDeviceSecretHeader: vi.fn(),
        setDeviceReplacedHandler: vi.fn(),
        clearReplacedDevice: vi.fn(),
        registerAppBottomSheets: record('registerAppBottomSheets'),
        registerChainAdapters: record('registerChainAdapters'),
        watchSharedStores: record('watchSharedStores'),
        syncAnalyticsConsent: record('syncAnalyticsConsent'),
        setLateResultsAllowed: () => undefined,
        updateQueryHeaders: record('updateQueryHeaders'),
        initNetworkStatus: vi.fn(() => {
            calls.push('initNetworkStatus')
            return Promise.resolve()
        }),
    }
})

vi.mock('@perawallet/wallet-core-shared', () => ({
    initDecimalConfig: mocks.initDecimalConfig,
    setDeviceSecretProvider: mocks.setDeviceSecretProvider,
}))
vi.mock('../clear-replaced-device', () => ({
    clearReplacedDevice: mocks.clearReplacedDevice,
}))
vi.mock('../bottom-sheet-registrations', () => ({
    registerAppBottomSheets: mocks.registerAppBottomSheets,
}))
vi.mock('../chain-adapters', () => ({
    registerChainAdapters: mocks.registerChainAdapters,
}))
vi.mock('../watchSharedStores.web', () => ({
    watchSharedStores: mocks.watchSharedStores,
}))
vi.mock('@perawallet/wallet-core-device', () => ({
    readDeviceSecretHeader: mocks.readDeviceSecretHeader,
    setDeviceReplacedHandler: mocks.setDeviceReplacedHandler,
    setLateResultsAllowed: mocks.setLateResultsAllowed,
}))
vi.mock('@perawallet/wallet-core-settings', () => ({
    syncAnalyticsConsent: mocks.syncAnalyticsConsent,
}))
vi.mock('../query-headers', () => ({
    updateQueryHeaders: mocks.updateQueryHeaders,
}))
vi.mock('@modules/network', () => ({
    initNetworkStatus: mocks.initNetworkStatus,
}))

import { initRuntime } from '../preReact.web'

describe('initRuntime (web)', () => {
    beforeEach(() => {
        mocks.calls.length = 0
        vi.clearAllMocks()
    })

    it('has no effect until called, so App.web.tsx can hold it until after hydration', () => {
        expect(mocks.calls).toEqual([])
    })

    it('configures Decimal, registers sheets and chain adapters, watches the shared stores, applies the analytics consent, sets backend headers and seeds network status', () => {
        initRuntime()

        expect(mocks.calls).toEqual([
            'initDecimalConfig',
            'registerAppBottomSheets',
            'registerChainAdapters',
            'watchSharedStores',
            'syncAnalyticsConsent',
            'updateQueryHeaders',
            'initNetworkStatus',
        ])
        expect(mocks.syncAnalyticsConsent).toHaveBeenCalledWith(
            mocks.setLateResultsAllowed,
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
})
