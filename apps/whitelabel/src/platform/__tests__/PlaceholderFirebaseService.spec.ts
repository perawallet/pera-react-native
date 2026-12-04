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

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { remoteConfigDefaultsRegistry } from '@perawallet/wallet-extension-platform'
import { RNFirebaseService } from '../PlaceholderFirebaseService'

describe('RNFirebaseService (placeholder)', () => {
    afterEach(() => {
        remoteConfigDefaultsRegistry.reset()
    })

    it('serves the declared remote config defaults and falls back for undeclared keys', async () => {
        remoteConfigDefaultsRegistry.declare({
            wl_test_a: 'x',
            wl_test_b: true,
            wl_test_c: 3,
        })
        const service = new RNFirebaseService()

        await service.initializeRemoteConfig()

        expect(service.getStringValue('wl_test_a')).toBe('x')
        expect(service.getBooleanValue('wl_test_b')).toBe(true)
        expect(service.getNumberValue('wl_test_c')).toBe(3)
        expect(service.getStringValue('wl_missing', 'fb')).toBe('fb')
        expect(service.getBooleanValue('wl_missing', true)).toBe(true)
        expect(service.getNumberValue('wl_missing', 7)).toBe(7)
    })

    it('serves a default declared after initialization', async () => {
        const service = new RNFirebaseService()
        await service.initializeRemoteConfig()

        remoteConfigDefaultsRegistry.declare({ wl_test_late: 'late' })

        expect(service.getStringValue('wl_test_late')).toBe('late')
    })

    it('reports no push token', async () => {
        await expect(new RNFirebaseService().getPushToken()).resolves.toBe(
            undefined,
        )
    })

    it('returns an unsubscribe function from addNotificationOpenListener', () => {
        const unsubscribe = new RNFirebaseService().addNotificationOpenListener(
            vi.fn(),
        )

        expect(unsubscribe).toBeTypeOf('function')
        expect(() => unsubscribe()).not.toThrow()
    })

    it('initializes notifications without a token', async () => {
        const result = await new RNFirebaseService().initializeNotifications()

        expect(result.token).toBeUndefined()
    })

    // Structural guarantee that it never asks for notification permission.
    it('never imports expo-notifications', () => {
        const source = readFileSync(
            path.resolve(__dirname, '../PlaceholderFirebaseService.ts'),
            'utf8',
        )

        expect(source).not.toMatch(/['"]expo-notifications['"]/)
    })

    it('reports push as supported so callers skip the unsupported-platform path', () => {
        expect(new RNFirebaseService().isSupported()).toBe(true)
    })

    // Metro swaps the real file by resolved path; if it stops exporting this
    // class the swap still applies but the platform's import silently breaks.
    it('swaps a file that still exports RNFirebaseService', () => {
        const realFile = path.resolve(
            __dirname,
            '../../../../../extensions/platform-react-native/src/services/firebase.ts',
        )

        expect(readFileSync(realFile, 'utf8')).toMatch(
            /export class RNFirebaseService\b/,
        )
    })
})
