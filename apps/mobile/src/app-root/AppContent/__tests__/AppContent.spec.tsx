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

import React from 'react'
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { config } from '@perawallet/wallet-core-config'
import type { PWInfoViewProps } from '@components/core'
import type { AppInitError } from '../../../useAppBootstrap'
import { AppContent } from '../AppContent'

const mockOpenSupport = vi.fn()
let mockHasOpenFailed = false
const mockRetryBootstrap = vi.fn()
const mockKeepWaiting = vi.fn()
let mockInitError: AppInitError | null = 'generic'

// The shared unit-test stub of @rneui/themed makes makeStyles ignore the
// provider; the real module is needed to see a missing ThemeProvider.
vi.mock('@rneui/themed', async importOriginal => importOriginal())
// Core components are stubbed: with the real makeStyles their StyleSheet output
// cannot be applied by react-dom in this environment, and they are not what
// this spec is about.
vi.mock('@components/EmptyView/EmptyView', () => ({
    EmptyView: ({
        body,
        button,
    }: {
        body: string
        button: React.ReactNode
    }) => (
        <div>
            <p>{body}</p>
            {button}
        </div>
    ),
}))
vi.mock('@components/core', async importOriginal => ({
    ...(await importOriginal<typeof import('@components/core')>()),
    PWButton: ({ title, onPress }: { title: string; onPress: () => void }) => (
        <button onClick={onPress}>{title}</button>
    ),
    PWInfoView: ({
        body,
        footerExtras,
        primaryAction,
        secondaryAction,
    }: PWInfoViewProps) => (
        <div>
            <p>{body}</p>
            {footerExtras}
            {[primaryAction, secondaryAction].map(
                action =>
                    action && (
                        <button
                            key={action.label}
                            onClick={action.onPress}
                        >
                            {action.label}
                        </button>
                    ),
            )}
        </div>
    ),
    PWText: ({ children }: { children: React.ReactNode }) => (
        <span>{children}</span>
    ),
}))
vi.mock('../../../useAppBootstrap', () => ({
    useAppBootstrap: () => ({
        bootstrapped: false,
        persister: undefined,
        fcmToken: undefined,
        initError: mockInitError,
        isUpdatingData: false,
        retryBootstrap: mockRetryBootstrap,
        keepWaiting: mockKeepWaiting,
    }),
}))
vi.mock('../../LaunchErrorScreen/useLaunchErrorSupport', () => ({
    useLaunchErrorSupport: () => ({
        openSupport: mockOpenSupport,
        hasOpenFailed: mockHasOpenFailed,
    }),
}))
const mockT = vi.fn((key: string, options?: Record<string, unknown>) =>
    options ? `${key} ${Object.values(options).join(' ')}` : key,
)
vi.mock('@hooks/useLanguage', () => ({
    useLanguage: () => ({ t: mockT }),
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

// Plain render on purpose: AppContent mounts the app's only ThemeProvider, so
// nothing above it may need a theme.
describe('AppContent without a surrounding theme', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockInitError = 'generic'
        mockHasOpenFailed = false
    })

    it('renders the bootstrap success path without throwing', () => {
        mockInitError = null

        expect(() => render(<AppContent />)).not.toThrow()
    })

    it('shows the generic body and wires the support action', () => {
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

    it('tells a locked device to unlock and retry', () => {
        mockInitError = 'keystore-locked'

        render(<AppContent />)

        expect(
            screen.getByText('app.initialization_failed.keystore_locked.body'),
        ).toBeTruthy()
    })

    it('asks for confirmation before going on without the wallet keys', () => {
        mockInitError = 'keystore-missing'

        render(<AppContent />)

        expect(
            screen.getByText('app.initialization_failed.keystore_missing.body'),
        ).toBeTruthy()
        fireEvent.click(
            screen.getByText(
                'app.initialization_failed.keystore_missing.continue',
            ),
        )
        expect(
            screen.getByText(
                'app.initialization_failed.keystore_missing.confirm_body',
            ),
        ).toBeTruthy()
        fireEvent.click(
            screen.getByText('app.initialization_failed.keystore_missing.back'),
        )
        fireEvent.click(screen.getByText('app.initialization_failed.retry'))
        expect(mockRetryBootstrap).toHaveBeenCalledTimes(1)
    })

    it('explains a startup that is taking too long and offers the retry', () => {
        mockInitError = 'stalled'

        render(<AppContent />)

        expect(
            screen.getByText('app.initialization_failed.stalled.body'),
        ).toBeTruthy()
        fireEvent.click(screen.getByText('app.initialization_failed.retry'))
        expect(mockRetryBootstrap).toHaveBeenCalledTimes(1)
    })

    it('lets a startup that is taking too long keep going', () => {
        mockInitError = 'stalled'

        render(<AppContent />)

        fireEvent.click(
            screen.getByText('app.initialization_failed.stalled.keep_waiting'),
        )
        expect(mockKeepWaiting).toHaveBeenCalledTimes(1)
        expect(mockRetryBootstrap).not.toHaveBeenCalled()
    })

    it('does not offer to keep waiting once startup has failed', () => {
        render(<AppContent />)

        expect(
            screen.queryByText(
                'app.initialization_failed.stalled.keep_waiting',
            ),
        ).toBeNull()
    })

    it('shows the support address once opening support has failed', () => {
        mockHasOpenFailed = true

        render(<AppContent />)

        expect(mockT).toHaveBeenCalledWith(
            'app.initialization_failed.support_failed',
            { url: config.supportBaseUrl },
        )
        expect(
            screen.getByText(
                `app.initialization_failed.support_failed ${config.supportBaseUrl}`,
            ),
        ).toBeTruthy()
    })
})
