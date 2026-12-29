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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const providerMock = vi.hoisted(() => ({
    deviceInfo: { getDeviceInstallationID: vi.fn() },
    secureItem: { read: vi.fn(), write: vi.fn(), remove: vi.fn() },
    keyValueStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {},
    },
}))
vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => providerMock,
}))

import {
    dropRestoredIntegrityToken,
    getRestoredTokenDeployment,
    INTEGRITY_RENEWAL_MARGIN_MS,
    INTEGRITY_RESTORE_TIMEOUT_MS,
    restoreIntegrityToken,
} from '../restoreIntegrityToken'
import {
    readSavedIntegrityToken,
    saveIntegrityToken,
} from '../savedIntegrityToken'
import { useAppIntegrityStore } from '../../store'

const items = new Map<string, Uint8Array>()

const savedToken = (remainingMs: number, overrides = {}) => ({
    integrityToken: 'saved-jwt',
    expiresAt: new Date(Date.now() + remainingMs).toISOString(),
    deviceInstallationId: 'device-1',
    ...overrides,
})

const storedToken = () => useAppIntegrityStore.getState().integrityToken

const DAY_MS = 24 * 60 * 60 * 1000

describe('restoreIntegrityToken', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        items.clear()
        providerMock.deviceInfo.getDeviceInstallationID
            .mockReset()
            .mockResolvedValue('device-1')
        providerMock.secureItem.read
            .mockReset()
            .mockImplementation(async name => items.get(name) ?? null)
        providerMock.secureItem.write
            .mockReset()
            .mockImplementation(async (name, bytes) => {
                items.set(name, bytes)
            })
        providerMock.secureItem.remove
            .mockReset()
            .mockImplementation(async name => {
                items.delete(name)
            })
        useAppIntegrityStore.getState().resetState()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('puts a token valid past the renewal margin in the store as fresh', async () => {
        const saved = savedToken(INTEGRITY_RENEWAL_MARGIN_MS + DAY_MS)
        await saveIntegrityToken('live', saved)

        await expect(restoreIntegrityToken('live')).resolves.toBe('fresh')

        const state = useAppIntegrityStore.getState()
        expect(state.integrityToken).toBe('saved-jwt')
        expect(state.expiresAt).toBe(saved.expiresAt)
        expect(state.status).toBe('success')
    })

    it('uses a token expiring within the margin, as renewable', async () => {
        await saveIntegrityToken('live', savedToken(DAY_MS))

        await expect(restoreIntegrityToken('live')).resolves.toBe('renewable')

        expect(storedToken()).toBe('saved-jwt')
    })

    it.each([
        ['an expired token', savedToken(-DAY_MS)],
        ['an unreadable expiry', savedToken(DAY_MS, { expiresAt: 'soon' })],
        [
            "another installation's token",
            savedToken(DAY_MS, { deviceInstallationId: 'device-2' }),
        ],
    ])('removes %s and restores nothing', async (_, saved) => {
        await saveIntegrityToken('live', saved)

        await expect(restoreIntegrityToken('live')).resolves.toBe('none')

        expect(storedToken()).toBeNull()
        await expect(readSavedIntegrityToken('live')).resolves.toBeNull()
    })

    it("does not use another deployment's token", async () => {
        await saveIntegrityToken('developer', savedToken(30 * DAY_MS))

        await expect(restoreIntegrityToken('live')).resolves.toBe('none')

        expect(storedToken()).toBeNull()
    })

    it('gives up on a slow read and ignores what it answers later', async () => {
        await saveIntegrityToken('live', savedToken(-DAY_MS))
        const bytes = items.get('pera.integrityToken.live')
        let answer: () => void = () => {}
        providerMock.secureItem.read.mockReturnValueOnce(
            new Promise(resolve => {
                answer = () => resolve(bytes)
            }),
        )

        const restore = restoreIntegrityToken('live')
        await vi.advanceTimersByTimeAsync(INTEGRITY_RESTORE_TIMEOUT_MS)
        await expect(restore).resolves.toBe('none')
        answer()
        await vi.advanceTimersByTimeAsync(0)

        expect(storedToken()).toBeNull()
        expect(providerMock.secureItem.remove).not.toHaveBeenCalled()
    })

    it('never rejects when the installation id cannot be read', async () => {
        await saveIntegrityToken('live', savedToken(30 * DAY_MS))
        providerMock.deviceInfo.getDeviceInstallationID.mockRejectedValue(
            new Error('no id'),
        )

        await expect(restoreIntegrityToken('live')).resolves.toBe('none')
    })

    it('drops a restored token from memory and storage, once', async () => {
        await saveIntegrityToken('live', savedToken(30 * DAY_MS))
        await restoreIntegrityToken('live')

        dropRestoredIntegrityToken()
        await vi.advanceTimersByTimeAsync(0)

        expect(storedToken()).toBeNull()
        expect(useAppIntegrityStore.getState().status).toBe('idle')
        await expect(readSavedIntegrityToken('live')).resolves.toBeNull()

        providerMock.secureItem.remove.mockClear()
        dropRestoredIntegrityToken()
        expect(providerMock.secureItem.remove).not.toHaveBeenCalled()
    })

    it("names the restored token's deployment until it is dropped", async () => {
        await saveIntegrityToken('developer', savedToken(30 * DAY_MS))
        await restoreIntegrityToken('developer')

        expect(getRestoredTokenDeployment()).toBe('developer')

        dropRestoredIntegrityToken()

        expect(getRestoredTokenDeployment()).toBeUndefined()
    })

    it('leaves a token minted since the restore alone', async () => {
        await saveIntegrityToken('live', savedToken(DAY_MS))
        await restoreIntegrityToken('live')
        useAppIntegrityStore.getState().setRegistration({
            integrityToken: 'minted-jwt',
            expiresAt: new Date(Date.now() + 30 * DAY_MS).toISOString(),
            keyId: null,
            deviceInstallationId: 'device-1',
        })

        dropRestoredIntegrityToken()

        expect(storedToken()).toBe('minted-jwt')
        expect(providerMock.secureItem.remove).not.toHaveBeenCalled()
    })
})
