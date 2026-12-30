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

import type { ReactNode } from 'react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const { shell } = vi.hoisted(() => ({ shell: { state: 'onboarding' } }))

vi.mock('../../../useWebAppShell.web', () => ({
    useWebAppShell: () => ({ shellState: shell.state, fcmToken: null }),
}))
vi.mock('@react-navigation/native', () => ({
    NavigationContainer: ({ children }: { children: ReactNode }) => children,
    useNavigationContainerRef: () => ({ navigate: vi.fn() }),
}))
vi.mock('@modules/settings/web', () => ({
    LeftoverDataPresenter: () => <div data-testid='leftover-data-presenter' />,
}))
vi.mock('@modules/prompts', () => ({
    PromptContainer: () => <div data-testid='prompt-container' />,
}))
vi.mock('@modules/bottom-sheet', () => ({ BottomSheetManager: () => null }))
vi.mock('@modules/vault', () => ({
    CreatePasswordScreen: () => null,
    PasskeyUnlockSetupScreen: () => null,
}))
vi.mock('@modules/onboarding/routes', () => ({
    OnboardingStackNavigator: () => null,
}))
vi.mock('@modules/ledger', () => ({ useLedgerHandoffTabExit: () => vi.fn() }))
vi.mock('@modules/dapp', () => ({ DappRequestRoutes: () => null }))
vi.mock('@components/DeviceRegistrar', () => ({ DeviceRegistrar: () => null }))
vi.mock('@components/CameraTabResult', () => ({
    CameraTabResult: () => null,
    useCameraTabResultStore: () => null,
}))
vi.mock('@routes/WebMainRoutes.web', () => ({ WebMainRoutes: () => null }))
vi.mock('@routes/useExpandedFlowNavigation.web', () => ({
    useOnboardingExpandedFlowNavigation: () => vi.fn(),
}))
vi.mock('@hooks/useIntegrityAccessStore.web', () => ({
    hasIntegrityCredential: vi.fn(),
    subscribeToIntegrityReady: vi.fn(),
}))
vi.mock('@hooks/useNavigationDocumentTitle', () => ({
    useNavigationDocumentTitle: () => undefined,
}))
vi.mock('@hooks/useIsDarkMode', () => ({ useIsDarkMode: () => false }))
vi.mock('@hooks/useLanguage', () => ({
    useLanguage: () => ({ t: (key: string) => key }),
}))
vi.mock('@theme/theme', () => ({ getNavigationTheme: () => ({}) }))
vi.mock('../../ApprovalPlaceholder', () => ({
    ApprovalPlaceholder: () => null,
}))
vi.mock('../../MainSurfaceLifecycle', () => ({
    MainSurfaceLifecycle: () => null,
}))

import { ShellRouter } from '../ShellRouter.web'

describe('ShellRouter (web)', () => {
    // The analytics question is asked before the first account exists.
    it('can prompt during onboarding, but not before the password is set', () => {
        shell.state = 'onboarding'
        const { rerender } = render(<ShellRouter />)
        expect(screen.getByTestId('prompt-container')).toBeTruthy()

        shell.state = 'create-password'
        rerender(<ShellRouter />)
        expect(screen.queryByTestId('prompt-container')).toBeNull()
    })

    it.each([
        ['create-password', true],
        ['onboarding', false],
        ['main', false],
    ])(
        'offers to clear leftover data in the %s shell: %s',
        (state, isOffered) => {
            shell.state = state
            render(<ShellRouter />)

            expect(
                screen.queryByTestId('leftover-data-presenter') !== null,
            ).toBe(isOffered)
        },
    )
})
