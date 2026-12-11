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

import { describe, it, expect, vi, beforeEach } from 'vitest'

const { deviceStoreMock, settingsStoreMock, storageKeyOf } = vi.hoisted(() => ({
    storageKeyOf: (deployment: string) =>
        deployment === 'live' ? 'algorand/mainnet' : 'algorand/testnet',
    deviceStoreMock: {
        setDeviceID: vi.fn(),
        setDeviceIdOrigin: vi.fn(),
        deviceIDs: new Map<string, string | null>(),
        deviceIdOrigins: {} as Record<string, string | undefined>,
    },
    settingsStoreMock: { setPreference: vi.fn() },
}))

vi.mock('@perawallet/wallet-core-device', () => ({
    useDeviceStore: { getState: () => deviceStoreMock },
    deviceIdForDeployment: (
        state: { deviceIDs: Map<string, string | null> },
        deployment: string,
    ) => state.deviceIDs.get(storageKeyOf(deployment)) ?? null,
    deviceIdOriginFor: (
        state: { deviceIdOrigins: Record<string, string | undefined> },
        deployment: string,
    ) => state.deviceIdOrigins[storageKeyOf(deployment)],
}))

vi.mock('@perawallet/wallet-core-settings', () => ({
    useSettingsStore: { getState: () => settingsStoreMock },
}))

import type { LegacyDeviceIdentifiers } from '@perawallet/wallet-extension-platform'
import { migrateDeviceIdentifiers } from '../migrateDevice'

const buildIdentifiers = (
    overrides: Partial<LegacyDeviceIdentifiers> = {},
): LegacyDeviceIdentifiers => ({
    notificationUserId: null,
    mainnetDeviceId: null,
    testnetDeviceId: null,
    lastSeenNotificationId: null,
    legacyFallbackDeviceId: null,
    ...overrides,
})

beforeEach(() => {
    deviceStoreMock.setDeviceID.mockReset()
    deviceStoreMock.setDeviceIdOrigin.mockReset()
    deviceStoreMock.deviceIDs = new Map()
    deviceStoreMock.deviceIdOrigins = {}
    settingsStoreMock.setPreference.mockReset()
})

describe('migrateDeviceIdentifiers', () => {
    it('does nothing when every identifier is null', () => {
        expect(migrateDeviceIdentifiers(buildIdentifiers())).toBe(0)

        expect(deviceStoreMock.setDeviceID).not.toHaveBeenCalled()
        expect(deviceStoreMock.setDeviceIdOrigin).not.toHaveBeenCalled()
        expect(settingsStoreMock.setPreference).not.toHaveBeenCalled()
    })

    it('writes the mainnet device id under the live deployment', () => {
        migrateDeviceIdentifiers(buildIdentifiers({ mainnetDeviceId: 'M1' }))

        expect(deviceStoreMock.setDeviceID).toHaveBeenCalledWith('live', 'M1')
        expect(deviceStoreMock.setDeviceID).toHaveBeenCalledTimes(1)
    })

    it('writes the testnet device id under the developer deployment', () => {
        migrateDeviceIdentifiers(buildIdentifiers({ testnetDeviceId: 'T1' }))

        expect(deviceStoreMock.setDeviceID).toHaveBeenCalledWith(
            'developer',
            'T1',
        )
        expect(deviceStoreMock.setDeviceID).toHaveBeenCalledTimes(1)
    })

    it('writes both device ids when both are present', () => {
        migrateDeviceIdentifiers(
            buildIdentifiers({ mainnetDeviceId: 'M', testnetDeviceId: 'T' }),
        )

        expect(deviceStoreMock.setDeviceID).toHaveBeenCalledWith('live', 'M')
        expect(deviceStoreMock.setDeviceID).toHaveBeenCalledWith(
            'developer',
            'T',
        )
        expect(deviceStoreMock.setDeviceID).toHaveBeenCalledTimes(2)
    })

    it('persists notificationUserId and lastSeenNotificationId as preferences', () => {
        const written = migrateDeviceIdentifiers(
            buildIdentifiers({
                mainnetDeviceId: 'M',
                testnetDeviceId: 'T',
                notificationUserId: 'user-1',
                lastSeenNotificationId: 42,
            }),
        )

        expect(written).toBe(4)

        expect(settingsStoreMock.setPreference).toHaveBeenCalledWith(
            'legacy.device.notificationUserId',
            'user-1',
        )
        expect(settingsStoreMock.setPreference).toHaveBeenCalledWith(
            'legacy.device.lastSeenNotificationId',
            42,
        )
    })

    it('persists lastSeenNotificationId when it is zero (not null)', () => {
        migrateDeviceIdentifiers(
            buildIdentifiers({ lastSeenNotificationId: 0 }),
        )

        expect(settingsStoreMock.setPreference).toHaveBeenCalledWith(
            'legacy.device.lastSeenNotificationId',
            0,
        )
    })

    it('does not write preferences whose values are null', () => {
        migrateDeviceIdentifiers(buildIdentifiers({ mainnetDeviceId: 'M' }))

        expect(settingsStoreMock.setPreference).not.toHaveBeenCalled()
    })

    it('falls back to the legacy single device id for mainnet when no per-network id exists', () => {
        migrateDeviceIdentifiers({
            notificationUserId: null,
            mainnetDeviceId: null,
            testnetDeviceId: null,
            lastSeenNotificationId: null,
            legacyFallbackDeviceId: 'LEGACY-1',
        })
        expect(deviceStoreMock.setDeviceID).toHaveBeenCalledWith(
            'live',
            'LEGACY-1',
        )
    })

    it('prefers the per-network id over the legacy fallback', () => {
        migrateDeviceIdentifiers({
            notificationUserId: null,
            mainnetDeviceId: 'MAIN-1',
            testnetDeviceId: null,
            lastSeenNotificationId: null,
            legacyFallbackDeviceId: 'LEGACY-1',
        })
        expect(deviceStoreMock.setDeviceID).toHaveBeenCalledWith(
            'live',
            'MAIN-1',
        )
        expect(deviceStoreMock.setDeviceID).not.toHaveBeenCalledWith(
            'live',
            'LEGACY-1',
        )
    })

    it('marks every migrated device id as migrated per network', () => {
        migrateDeviceIdentifiers(
            buildIdentifiers({ mainnetDeviceId: 'M', testnetDeviceId: 'T' }),
        )

        expect(deviceStoreMock.setDeviceIdOrigin).toHaveBeenCalledWith(
            'live',
            'migrated',
        )
        expect(deviceStoreMock.setDeviceIdOrigin).toHaveBeenCalledWith(
            'developer',
            'migrated',
        )
        expect(deviceStoreMock.setDeviceIdOrigin).toHaveBeenCalledTimes(2)
    })

    it('does not extend the legacy single-id fallback to testnet', () => {
        // Device ids key per-network backend deployments (separate
        // databases); the single legacy id is a mainnet record, so testnet
        // must stay unset rather than reuse an id the testnet backend
        // never minted.
        migrateDeviceIdentifiers(
            buildIdentifiers({ legacyFallbackDeviceId: 'LEGACY-1' }),
        )

        expect(deviceStoreMock.setDeviceID).toHaveBeenCalledWith(
            'live',
            'LEGACY-1',
        )
        expect(deviceStoreMock.setDeviceID).toHaveBeenCalledTimes(1)
        expect(deviceStoreMock.setDeviceIdOrigin).toHaveBeenCalledWith(
            'live',
            'migrated',
        )
        expect(deviceStoreMock.setDeviceIdOrigin).toHaveBeenCalledTimes(1)
    })

    it('re-flags a superseded id as recreated instead of stomping the live id on re-run', () => {
        // Case 1: we already wrote the migrated id (origin 'migrated') and
        // registration's recreate-fallback replaced it — retrying is pointless.
        deviceStoreMock.deviceIDs.set('algorand/mainnet', 'RECREATED-1')
        deviceStoreMock.deviceIdOrigins = { 'algorand/mainnet': 'migrated' }

        const written = migrateDeviceIdentifiers(
            buildIdentifiers({ mainnetDeviceId: 'M1' }),
        )

        expect(written).toBe(0)
        expect(deviceStoreMock.setDeviceID).not.toHaveBeenCalled()
        expect(deviceStoreMock.setDeviceIdOrigin).toHaveBeenCalledWith(
            'live',
            'recreated',
        )
    })

    it('writes the migrated id over an id registration minted before this step ever ran', () => {
        // Case 2: no origin flag, so the migrated id was never tried. Keying
        // the skip on id inequality alone discarded it permanently — the exact
        // orphaning this ticket measures. `pera_7_migration` defaults to false,
        // so registering first and migrating on a later launch is routine.
        deviceStoreMock.deviceIDs.set('algorand/mainnet', 'REGISTERED-FIRST')
        deviceStoreMock.deviceIdOrigins = {}

        migrateDeviceIdentifiers(buildIdentifiers({ mainnetDeviceId: 'M1' }))

        expect(deviceStoreMock.setDeviceID).toHaveBeenCalledWith('live', 'M1')
        expect(deviceStoreMock.setDeviceIdOrigin).toHaveBeenCalledWith(
            'live',
            'migrated',
        )
    })

    it('leaves an already-recreated id untouched on a further re-run', () => {
        deviceStoreMock.deviceIDs.set('algorand/mainnet', 'RECREATED-1')
        deviceStoreMock.deviceIdOrigins = { 'algorand/mainnet': 'recreated' }

        const written = migrateDeviceIdentifiers(
            buildIdentifiers({ mainnetDeviceId: 'M1' }),
        )

        expect(written).toBe(0)
        expect(deviceStoreMock.setDeviceID).not.toHaveBeenCalled()
        expect(deviceStoreMock.setDeviceIdOrigin).not.toHaveBeenCalled()
    })

    it('idempotently re-writes the migrated id when it is still the active one', () => {
        deviceStoreMock.deviceIDs.set('algorand/mainnet', 'M1')

        migrateDeviceIdentifiers(buildIdentifiers({ mainnetDeviceId: 'M1' }))

        expect(deviceStoreMock.setDeviceID).toHaveBeenCalledWith('live', 'M1')
        expect(deviceStoreMock.setDeviceIdOrigin).toHaveBeenCalledWith(
            'live',
            'migrated',
        )
    })
})
