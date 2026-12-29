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
import { logger } from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    readSavedIntegrityToken,
    removeSavedIntegrityTokens,
    saveIntegrityToken,
} from '../savedIntegrityToken'

const saved = {
    integrityToken: 'saved-jwt',
    expiresAt: '2030-01-01T00:00:00.000Z',
    deviceInstallationId: 'device-1',
}

const writeRaw = (name: string, value: string) =>
    getProvider().secureItem.write(name, new TextEncoder().encode(value))

describe('savedIntegrityToken', () => {
    beforeEach(async () => {
        await removeSavedIntegrityTokens()
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('reads back what was saved, per deployment', async () => {
        await saveIntegrityToken('live', saved)

        await expect(readSavedIntegrityToken('live')).resolves.toEqual(saved)
        await expect(readSavedIntegrityToken('developer')).resolves.toBeNull()
    })

    it('removes only the deployments it is given', async () => {
        await saveIntegrityToken('live', saved)
        await saveIntegrityToken('developer', saved)

        await removeSavedIntegrityTokens(['developer'])

        await expect(readSavedIntegrityToken('live')).resolves.toEqual(saved)
        await expect(readSavedIntegrityToken('developer')).resolves.toBeNull()
    })

    it('removes every deployment by default', async () => {
        await saveIntegrityToken('live', saved)
        await saveIntegrityToken('developer', saved)

        await removeSavedIntegrityTokens()

        await expect(readSavedIntegrityToken('live')).resolves.toBeNull()
        await expect(readSavedIntegrityToken('developer')).resolves.toBeNull()
    })

    it.each([
        ['text that is not JSON', 'saved-jwt'],
        ['JSON of another shape', JSON.stringify({ token: 'saved-jwt' })],
        ['an empty token', JSON.stringify({ ...saved, integrityToken: '' })],
    ])('reads %s as nothing saved', async (_, value) => {
        await writeRaw('pera.integrityToken.live', value)

        await expect(readSavedIntegrityToken('live')).resolves.toBeNull()
    })

    it('never rejects when secure storage fails, and never logs the token', async () => {
        const { secureItem } = getProvider()
        const warn = vi.spyOn(logger, 'warn')
        const error = vi.spyOn(logger, 'error')
        vi.spyOn(secureItem, 'read').mockRejectedValue(new Error('locked'))
        vi.spyOn(secureItem, 'write').mockRejectedValue(new Error('refused'))
        vi.spyOn(secureItem, 'remove').mockRejectedValue(new Error('refused'))

        await expect(readSavedIntegrityToken('live')).resolves.toBeNull()
        await expect(saveIntegrityToken('live', saved)).resolves.toBeUndefined()
        await expect(removeSavedIntegrityTokens()).resolves.toBeUndefined()

        expect(warn).toHaveBeenCalled()
        expect(
            JSON.stringify([warn.mock.calls, error.mock.calls]),
        ).not.toContain('saved-jwt')
    })

    it('never logs the token of a value it cannot parse', async () => {
        const warn = vi.spyOn(logger, 'warn')
        await writeRaw('pera.integrityToken.live', 'saved-jwt')

        await readSavedIntegrityToken('live')

        expect(JSON.stringify(warn.mock.calls)).not.toContain('saved-jwt')
    })
})
