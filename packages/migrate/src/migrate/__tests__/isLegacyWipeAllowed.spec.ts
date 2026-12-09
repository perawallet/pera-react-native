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

const { remoteConfigMock, storeMock } = vi.hoisted(() => ({
    remoteConfigMock: {
        getBooleanValue: vi.fn(),
    },
    storeMock: { configOverrides: {} as Record<string, boolean> },
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({ remoteConfig: remoteConfigMock }),
}))

vi.mock('@perawallet/wallet-core-remote-config', () => ({
    RemoteConfigKeys: { pera_7_legacy_wipe: 'pera_7_legacy_wipe' },
    useRemoteConfigStore: { getState: () => storeMock },
    readRemoteConfigWithOverrides: (service: unknown) => service,
}))

import { isLegacyWipeAllowed } from '../isLegacyWipeAllowed'

describe('isLegacyWipeAllowed', () => {
    beforeEach(() => {
        storeMock.configOverrides = {}
        // Mirrors a service that has not fetched: it hands back the fallback.
        remoteConfigMock.getBooleanValue.mockReset()
        remoteConfigMock.getBooleanValue.mockImplementation(
            (_key: string, fallback: boolean) => fallback,
        )
    })

    it('is off when remote config has not been fetched', () => {
        expect(isLegacyWipeAllowed()).toBe(false)
    })

    it('is off when the fetched flag is off', () => {
        remoteConfigMock.getBooleanValue.mockReturnValue(false)

        expect(isLegacyWipeAllowed()).toBe(false)
    })

    it('is on when the fetched flag is on', () => {
        remoteConfigMock.getBooleanValue.mockReturnValue(true)

        expect(isLegacyWipeAllowed()).toBe(true)
    })

    it('reads the pera_7_legacy_wipe key', () => {
        isLegacyWipeAllowed()

        expect(remoteConfigMock.getBooleanValue).toHaveBeenCalledWith(
            'pera_7_legacy_wipe',
            false,
        )
    })
})
