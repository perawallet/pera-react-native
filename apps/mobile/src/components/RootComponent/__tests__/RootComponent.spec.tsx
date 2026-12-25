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

import {
    describe,
    it,
    expect,
    beforeEach,
    afterEach,
    vi,
    type Mock,
} from 'vitest'
import { act, render, screen } from '@test-utils/render'
import { RootComponent } from '../RootComponent'
import { useAutoLockListener } from '@modules/security/components/AutoLockGuard/useAutoLockListener'
import { useLockScreen } from '@modules/security/components/AutoLockGuard/useLockScreen'
import { useDeviceRegistration } from '@perawallet/wallet-core-device'
import { useNeedsMigration } from '@perawallet/wallet-core-migrate'
import { useDeviceProofLifecycle } from '@hooks/useDeviceProofLifecycle'

// PromptContainer (T&C re-acceptance, PIN setup) must render
// (a) inside RootContentContainer, above the navigator, and (b) inside
// AutoLockGuard's children so the lock overlay hides it. Mounted outside
// AutoLockGuard it is orphaned and swallows touches, so this test pins that
// mount point by driving the real AutoLockGuard + PromptContainer + usePromptContainer
// through the guard's public hook seams, everything else stubbed inert.

vi.mock('@routes/index', () => ({ MainRoutes: () => null }))
vi.mock('@modules/webview/shell', () => ({ WebViewOverlay: () => null }))
vi.mock('@modules/migration/shell', () => ({ useLegacyDataWipe: vi.fn() }))
vi.mock('@components/OfflineBanner', () => ({ OfflineBanner: () => null }))
// Marker wrappers, not passthroughs: the mount point is what the second
// describe block below asserts, so the tree has to say which provider wrapped
// the app content — the same reason PromptContainer is stubbed as a marker.
vi.mock('@modules/connections/shell', () => ({
    ConnectionsProvider: ({ children }: React.PropsWithChildren) => (
        <div data-testid='connections-provider'>{children}</div>
    ),
}))
vi.mock('@modules/walletconnect/shell', () => ({
    PairingProgressOverlay: () => null,
}))
vi.mock('@modules/signing/components/SigningOverlays', () => ({
    SigningOverlays: () => null,
}))
vi.mock('@modules/multisig/components/MultisigOverlays', () => ({
    MultisigOverlays: () => null,
}))
vi.mock('@modules/swap/components/SwapOverlays', () => ({
    SwapOverlays: () => null,
}))
vi.mock(
    '@modules/multisig/hooks/useSyncMultisigAccountsOnNetworkSwitch',
    () => ({
        useSyncMultisigAccountsOnNetworkSwitch: vi.fn(),
    }),
)
vi.mock('@modules/cloud-backup', () => ({
    useBackupSyncLifecycle: () => undefined,
}))

vi.mock('@hooks/useDeviceProofLifecycle', () => ({
    useDeviceProofLifecycle: vi.fn(),
}))

vi.mock('@modules/network', () => ({
    useNetworkStatusListener: vi.fn(),
}))
vi.mock('@modules/token', () => ({
    useTokenListener: vi.fn(),
}))
vi.mock('@hooks/useNotificationReceivedListener', () => ({
    useNotificationReceivedListener: vi.fn(),
}))
vi.mock('@modules/widgets/shell', () => ({
    WidgetSnapshotSync: () => <div data-testid='widget-snapshot-sync' />,
}))
vi.mock('@modules/watch/shell', () => ({ WatchHost: () => null }))
vi.mock('@modules/deeplink/shell', () => ({
    useNotificationDeeplinkListener: vi.fn(),
    useAppQuickActions: vi.fn(),
    usePendingScanRequest: vi.fn(),
}))
vi.mock('@hooks/useErrorToast', () => ({
    useErrorToast: () => ({ showError: vi.fn() }),
}))
vi.mock('@perawallet/wallet-core-device', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-device')
    >()),
    useDeviceRegistration: vi.fn(),
}))
// Pairs with the useDeviceRegistration stub above to keep DeviceRegistrar
// inert; without it the real hook reaches into wallet-core-messages, which the
// full-module mock below deliberately does not carry.
vi.mock('@hooks/useDeviceAccountRegistrations', () => ({
    useDeviceAccountRegistrations: vi.fn(() => []),
}))
vi.mock('@perawallet/wallet-core-migrate', () => ({
    useNeedsMigration: vi.fn(() => ({
        isChecking: false,
        needsMigration: false,
    })),
}))
vi.mock('@perawallet/wallet-core-messages', () => ({
    useReplayNotificationMutes: vi.fn(() => vi.fn()),
}))
vi.mock('@perawallet/wallet-core-security', () => ({
    usePinCode: vi.fn(() => ({
        checkPinEnabled: vi.fn().mockResolvedValue(false),
    })),
    useSecurityStore: (selector: (state: unknown) => unknown) =>
        selector({ legacyPinImport: null }),
    // Read by the biometrics-disabled prompt candidate; nothing disabled
    // biometrics in these scenarios, so it never becomes due.
    useBiometrics: vi.fn(() => ({
        disabledReason: null,
        acknowledgeBiometricsDisabled: vi.fn(),
        enableBiometrics: vi.fn(),
    })),
}))
vi.mock('@modules/accounts/shell', () => ({
    useNetworkChipFollowsSelection: vi.fn(),
}))
vi.mock('@perawallet/wallet-core-accounts', () => ({
    useAllAccounts: vi.fn(() => [{ address: 'ACCOUNT_1' }]),
    useHasAccounts: vi.fn(() => true),
    useSyncNewAccounts: vi.fn(),
    useAbandonedImportSeedSweep: vi.fn(),
    useHiddenTokensInvalidation: vi.fn(),
    useRegisteredChainIds: vi.fn(() => ['algorand']),
    WIPE_IN_PROGRESS_KEY: 'wipe-in-progress',
}))

// The T&C gate is the trigger this test drives: real usePromptContainer,
// stubbed content so the assertion is "is the prompt slot visible", not a
// re-test of TermsAcceptanceView's own WebView rendering.
const mockUseTermsAcceptance = vi.fn()
vi.mock('@modules/onboarding/hooks/useTermsAcceptance', () => ({
    useTermsAcceptance: () => mockUseTermsAcceptance(),
}))
vi.mock('@modules/onboarding/components/TermsAndConditionsSheet', () => ({
    TERMS_ACCEPTANCE_PROMPT_ID: 'terms_acceptance_prompt',
    TermsAcceptancePrompt: () => (
        <div data-testid='terms-acceptance-prompt'>terms-acceptance-prompt</div>
    ),
}))

// The banner surface is queued by the prompt container, so it is part of the
// container's import graph. Stubbed here for the same reason the terms
// prompt is: this file tests the mount point, not what a prompt renders.
vi.mock('@modules/prompts/hooks/useBannerPrompt', () => ({
    useBannerPrompt: () => ({ isDue: false, isForced: false }),
}))
vi.mock('@modules/prompts/components/BannerPrompt', () => ({
    BANNER_PROMPT_ID: 'banner_prompt',
    BannerPrompt: () => <div data-testid='banner-prompt'>banner-prompt</div>,
}))

// Same reason as the banner surface above: part of the container's import
// graph now, stubbed so this file stays about the mount point.
vi.mock('@modules/prompts/hooks/useLegacyQuantumPrompt', () => ({
    useLegacyQuantumPrompt: () => ({
        isDue: false,
        shouldUseDependentAwareCopy: false,
    }),
}))
vi.mock('@modules/prompts/components/LegacyQuantumPrompt', () => ({
    LegacyQuantumPrompt: () => (
        <div data-testid='legacy-quantum-prompt'>legacy-quantum-prompt</div>
    ),
}))

vi.mock('@perawallet/wallet-core-settings', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-settings')
    >()),
    useAnalyticsConsent: () => ({ consent: 'granted', setConsent: vi.fn() }),
}))

// AutoLockGuard's own JSX (the display-hiding wrapper + LockOverlayProvider)
// stays real; only its two data-fetching hooks are stubbed so the guard's
// active/inactive state is directly controllable per test.
vi.mock(
    '@modules/security/components/AutoLockGuard/useAutoLockListener',
    () => ({
        useAutoLockListener: vi.fn(),
    }),
)
vi.mock('@modules/security/components/AutoLockGuard/useLockScreen', () => ({
    useLockScreen: vi.fn(),
}))

const setGuardActive = (
    isChecking: boolean,
    isInitialized = true,
    isWipeRecoveryRequired = false,
) => {
    ;(useAutoLockListener as Mock).mockReturnValue({
        isLocked: false,
        isChecking,
        isInitialized,
        isWipeRecoveryRequired,
        unlock: vi.fn(),
        handleResetData: vi.fn(),
    })
    ;(useLockScreen as Mock).mockReturnValue({
        hasError: false,
        isLockedOut: false,
        remainingSeconds: 0,
        isDuressWipeInProgress: false,
        handlePinComplete: vi.fn(),
        handleErrorAnimationComplete: vi.fn(),
    })
}

describe('RootComponent PromptContainer mount point', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        mockUseTermsAcceptance.mockReturnValue({
            needsAcceptance: true,
            currentVersion: '2',
            acceptCurrentTerms: vi.fn(),
        })
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('shows the T&C prompt as soon as the lock guard clears', () => {
        setGuardActive(false)

        render(<RootComponent fcmToken={null} />)

        // No display delay for a gate: it holds bottom-sheet presentation from
        // the moment it is due, so a delay would leave a window where the app
        // looks usable but silently discards sheets.
        expect(screen.getByTestId('terms-acceptance-prompt')).toBeTruthy()
    })

    it('never surfaces the prompt while the lock guard is active', () => {
        setGuardActive(true)

        render(<RootComponent fcmToken={null} />)

        act(() => {
            vi.advanceTimersByTime(3000)
        })

        expect(screen.queryByTestId('terms-acceptance-prompt')).toBeNull()
    })

    it('defers device registration until startup wipe recovery has finished', () => {
        vi.mocked(useDeviceRegistration).mockClear()
        setGuardActive(true, false)
        const { rerender } = render(<RootComponent fcmToken={null} />)

        expect(useDeviceRegistration).not.toHaveBeenCalled()

        setGuardActive(false, true, true)
        rerender(<RootComponent fcmToken={null} />)

        expect(useDeviceRegistration).not.toHaveBeenCalled()

        setGuardActive(false)
        rerender(<RootComponent fcmToken={null} />)

        expect(useDeviceRegistration).toHaveBeenCalled()
    })
})

// The registry provider owns every connection handler's lifecycle: pairing,
// the approval and success sheets, the reconnect sweep, and the legacy-session
// migration all hang off this one mount. Nothing else in the app asserts it,
// so moving the mount out from around the app content has to fail here or it
// fails nowhere.
describe('RootComponent connections provider mount point', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        mockUseTermsAcceptance.mockReturnValue({
            needsAcceptance: true,
            currentVersion: '2',
            acceptCurrentTerms: vi.fn(),
        })
        setGuardActive(false)
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('wraps the app content in ConnectionsProvider', () => {
        render(<RootComponent fcmToken={null} />)

        const provider = screen.getByTestId('connections-provider')
        // Containment, not mere presence: every consumer of
        // `useConnectionRegistry` renders inside the app content, so a
        // provider mounted as a sibling would type-check and still throw.
        expect(
            provider.contains(screen.getByTestId('terms-acceptance-prompt')),
        ).toBe(true)
    })

    // A sibling, not a hook in RootComponent: its subscriptions would
    // otherwise re-render the whole app on every refetch.
    it('mounts the widget snapshot sync outside the app content', () => {
        render(<RootComponent fcmToken={null} />)

        const sync = screen.getByTestId('widget-snapshot-sync')
        expect(screen.getByTestId('connections-provider').contains(sync)).toBe(
            false,
        )
    })
})

describe('RootComponent device proofs', () => {
    it.each([
        [{ isChecking: true, needsMigration: false }, false],
        [{ isChecking: false, needsMigration: true }, false],
        [{ isChecking: false, needsMigration: false }, true],
    ])('with the migration at %o, are enabled: %s', (gate, isEnabled) => {
        vi.mocked(useNeedsMigration).mockReturnValue({
            ...gate,
            dismiss: vi.fn(),
            setSkipped: vi.fn(),
            markStarted: vi.fn(),
        })
        setGuardActive(false)

        render(<RootComponent fcmToken={null} />)

        expect(useDeviceProofLifecycle).toHaveBeenLastCalledWith({ isEnabled })
    })
})
