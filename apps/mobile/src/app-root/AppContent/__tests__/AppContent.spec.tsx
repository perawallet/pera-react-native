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

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent } from '@test-utils/render'
import type { AppInitError } from '../../../useAppBootstrap'
import { AppContent } from '../AppContent'

const mockOpenSupport = vi.fn()
let mockHasOpenFailed = false
const mockRetryBootstrap = vi.fn()
let mockInitError: AppInitError | null = 'generic'

vi.mock('../../../useAppBootstrap', () => ({
    useAppBootstrap: () => ({
        bootstrapped: false,
        persister: undefined,
        fcmToken: undefined,
        initError: mockInitError,
        isUpdatingData: false,
        retryBootstrap: mockRetryBootstrap,
    }),
}))
vi.mock('../useLaunchErrorSupport', () => ({
    useLaunchErrorSupport: () => ({
        openSupport: mockOpenSupport,
        hasOpenFailed: mockHasOpenFailed,
    }),
}))
vi.mock('@hooks/useLanguage', () => ({
    useLanguage: () => ({ t: (key: string) => key }),
}))
vi.mock('@perawallet/wallet-core-app-integrity', () => ({
    useAppIntegrityBootstrap: vi.fn(),
}))
vi.mock('@hooks/useCrashReporterBinding', () => ({
    useCrashReporterBinding: vi.fn(),
}))
vi.mock('@hooks/useOrientationPolicy', () => ({
    useOrientationPolicy: vi.fn(),
}))
vi.mock('@hooks/useSystemBarsAppearance', () => ({
    useSystemBarsAppearance: vi.fn(),
}))
vi.mock('../../../bootstrap/passkey-autofill', () => ({
    usePasskeyAutofillLifecycle: vi.fn(),
}))
vi.mock('../../../providers/AppProviders', () => ({
    AppProviders: () => null,
}))
vi.mock('@components/RootComponent', () => ({ RootComponent: () => null }))

describe('AppContent launch error', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockInitError = 'generic'
        mockHasOpenFailed = false
    })

    it('shows the generic body and a support action that works without bootstrap', () => {
        render(<AppContent />)

        expect(screen.getByText('app.initialization_failed.body')).toBeTruthy()
        fireEvent.click(screen.getByText('app.initialization_failed.support'))
        expect(mockOpenSupport).toHaveBeenCalledTimes(1)
    })

    it('offers the same support action on the keystore error', () => {
        mockInitError = 'keystore'

        render(<AppContent />)

        expect(
            screen.getByText('app.initialization_failed.keystore.body'),
        ).toBeTruthy()
        expect(
            screen.getByText('app.initialization_failed.support'),
        ).toBeTruthy()
    })

    it('shows the support address once opening support has failed', () => {
        mockHasOpenFailed = true

        render(<AppContent />)

        expect(
            screen.getByText('app.initialization_failed.support_failed'),
        ).toBeTruthy()
    })
})
