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

import { describe, expect, it, beforeEach, vi } from 'vitest'
import { getStoreRegistry } from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    readSavedIntegrityToken,
    saveIntegrityToken,
} from '../../services/savedIntegrityToken'
import { useAppIntegrityStore } from '../store'

const STORE_NAME = 'app-integrity-store'

const readPersistedState = (): Record<string, unknown> => {
    const raw = getProvider().keyValueStorage.getItem(STORE_NAME)
    return raw ? JSON.parse(raw).state : {}
}

describe('useAppIntegrityStore', () => {
    beforeEach(() => {
        vi.restoreAllMocks()
        useAppIntegrityStore.getState().resetState()
    })

    it('stores a registration result', () => {
        useAppIntegrityStore.getState().setRegistration({
            integrityToken: 'jwt',
            expiresAt: '2026-07-01',
            keyId: 'k1',
            deviceInstallationId: 'd1',
        })
        const state = useAppIntegrityStore.getState()
        expect(state.integrityToken).toBe('jwt')
        expect(state.keyId).toBe('k1')
        expect(state.status).toBe('success')
        expect(state.lastSuccessAt).not.toBeNull()
    })

    it('never persists the bearer token or its expiry to storage', () => {
        useAppIntegrityStore.getState().setRegistration({
            integrityToken: 'jwt',
            expiresAt: '2026-07-01',
            keyId: 'k1',
            deviceInstallationId: 'd1',
        })

        const persisted = readPersistedState()
        // The attestation token is a bearer credential and key-value storage
        // is unencrypted, so it must never land there.
        expect(persisted.integrityToken).toBeUndefined()
        expect(persisted.expiresAt).toBeUndefined()
        // Non-secret identifiers are still persisted.
        expect(persisted.keyId).toBe('k1')
        expect(persisted.deviceInstallationId).toBe('d1')
    })

    it('takes a restored token without touching the identifiers', () => {
        useAppIntegrityStore.getState().setError('boom')

        useAppIntegrityStore.getState().restoreToken({
            integrityToken: 'jwt',
            expiresAt: '2026-07-01',
        })

        expect(useAppIntegrityStore.getState()).toMatchObject({
            integrityToken: 'jwt',
            expiresAt: '2026-07-01',
            status: 'success',
            lastError: null,
            keyId: null,
            deviceInstallationId: null,
            lastSuccessAt: null,
        })
    })

    it('clears the token and keeps the rest', () => {
        useAppIntegrityStore.getState().setRegistration({
            integrityToken: 'jwt',
            expiresAt: '2026-07-01',
            keyId: 'k1',
            deviceInstallationId: 'd1',
        })

        useAppIntegrityStore.getState().clearToken()

        const state = useAppIntegrityStore.getState()
        expect(state).toMatchObject({
            integrityToken: null,
            expiresAt: null,
            status: 'idle',
            keyId: 'k1',
            deviceInstallationId: 'd1',
        })
        expect(state.lastSuccessAt).not.toBeNull()
    })

    it('removes the saved tokens when its storage is cleared', async () => {
        await saveIntegrityToken('live', {
            integrityToken: 'jwt',
            expiresAt: '2030-01-01T00:00:00.000Z',
            deviceInstallationId: 'd1',
        })

        getStoreRegistry()
            .find(store => store.name === STORE_NAME)
            ?.clearStorage()

        await expect(readSavedIntegrityToken('live')).resolves.toBeNull()
    })

    it('records errors', () => {
        useAppIntegrityStore.getState().setError('boom')
        const state = useAppIntegrityStore.getState()
        expect(state.status).toBe('error')
        expect(state.lastError).toBe('boom')
    })

    it('resets to defaults', () => {
        useAppIntegrityStore.getState().setError('boom')
        useAppIntegrityStore.getState().resetState()
        expect(useAppIntegrityStore.getState().status).toBe('idle')
        expect(useAppIntegrityStore.getState().lastError).toBeNull()
    })
})
