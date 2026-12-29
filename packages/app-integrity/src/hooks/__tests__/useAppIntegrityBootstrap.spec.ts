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

// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import {
    IntegrityRequiredError,
    notifyIntegrityRefused,
} from '@perawallet/wallet-core-shared'

const mockMode = vi.hoisted(() => ({ current: 'live' }))
vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useWalletDeployment: () => mockMode.current,
}))

const startMock = vi.fn()
vi.mock('../../services/registerAppIntegrity', () => ({
    startAppIntegrity: (...a: unknown[]) => startMock(...a),
}))

const dropMock = vi.fn()
vi.mock('../../services/restoreIntegrityToken', () => ({
    dropRestoredIntegrityToken: () => dropMock(),
    getRestoredTokenDeployment: () => 'live',
}))

import { useAppIntegrityBootstrap } from '../useAppIntegrityBootstrap'
import { useAppIntegrityStore } from '../../store'

const refuse = (code: string, deployment: 'live' | 'developer' = 'live') =>
    notifyIntegrityRefused(
        new IntegrityRequiredError({
            code,
            status: 403,
            hadToken: true,
            deployment,
        }),
    )

describe('useAppIntegrityBootstrap', () => {
    beforeEach(() => {
        startMock.mockReset().mockResolvedValue(undefined)
        dropMock.mockReset()
        useAppIntegrityStore.getState().resetState()
        mockMode.current = 'live'
    })

    it.each(['live', 'developer'])(
        'starts on boot against the %s deployment when there is no valid token',
        deployment => {
            mockMode.current = deployment
            renderHook(() => useAppIntegrityBootstrap())
            expect(startMock).toHaveBeenCalledOnce()
            expect(startMock).toHaveBeenCalledWith({ deployment })
        },
    )

    it('does not start again when an unexpired token exists', () => {
        useAppIntegrityStore.getState().setRegistration({
            integrityToken: 'jwt',
            expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
            keyId: null,
            deviceInstallationId: 'd1',
        })
        renderHook(() => useAppIntegrityBootstrap())
        expect(startMock).not.toHaveBeenCalled()
    })

    it('drops the restored token when the backend calls it invalid', () => {
        const { unmount } = renderHook(() => useAppIntegrityBootstrap())

        refuse('APP_INTEGRITY_TOKEN_INVALID')

        expect(dropMock).toHaveBeenCalledOnce()
        unmount()
    })

    it('keeps the token when the other deployment calls it invalid', () => {
        const { unmount } = renderHook(() => useAppIntegrityBootstrap())

        refuse('APP_INTEGRITY_TOKEN_INVALID', 'developer')

        expect(dropMock).not.toHaveBeenCalled()
        unmount()
    })

    it('keeps the token on any other refusal', () => {
        const { unmount } = renderHook(() => useAppIntegrityBootstrap())

        refuse('APP_INTEGRITY_TOKEN_REQUIRED')

        expect(dropMock).not.toHaveBeenCalled()
        unmount()
    })

    it('stops listening for refusals on unmount', () => {
        const { unmount } = renderHook(() => useAppIntegrityBootstrap())
        unmount()

        refuse('APP_INTEGRITY_TOKEN_INVALID')

        expect(dropMock).not.toHaveBeenCalled()
    })
})
