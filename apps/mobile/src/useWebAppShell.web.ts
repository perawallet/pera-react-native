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

import { useEffect, useRef, useState } from 'react'
import { getSurface } from '@perawallet/wallet-extension-platform-chrome'
import { getCurrentApproval } from '@perawallet/wallet-core-browser-runtime'
import { requireSessionMasterKey } from '@perawallet/wallet-extension-vault-chrome'
import {
    checkLegacyMaterial,
    getKeystore,
    getProvider,
    setEngineKeySource,
} from '@perawallet/wallet-extension-provider'
import {
    getDatabase,
    initializeDatabase,
} from '@perawallet/wallet-core-database'
import { seedNativeAssets } from '@perawallet/wallet-core-assets'
import {
    createSyncStorePorts,
    getSyncService,
    initializeSyncService,
} from '@perawallet/wallet-core-background'
import { broadcasterChainAdapters } from '@perawallet/wallet-core-signing'
import {
    backfillAccountRecords,
    hydrateAccountChainStates,
    useAccountsStore,
    useFoundAccounts,
    useHasAccounts,
} from '@perawallet/wallet-core-accounts'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import { config } from '@perawallet/wallet-core-config'
import { usePasskeySetupStore, useVaultLockState } from '@modules/vault'
import { useDatabaseReadinessStore } from '@hooks/useDatabaseReadinessStore.web'
import { useShowOnboarding } from '@hooks/useShowOnboarding'
import { queryClient } from '@providers/QueryProvider'
import { bindMigrationOutcomeSink } from './bootstrap/migration-outcome-sink'
import { reconcileIfOnlyPage } from './bootstrap/reconcileIfOnlyPage.web'
import { settleCardSession } from './bootstrap/settleCardSession'
import { waitForStoreHydration } from './bootstrap/waitForStoreHydration'

// Past it this launch backfills nothing and the next one retries; see
// waitForStoreHydration for why the wait needs a ceiling at all.
const ACCOUNTS_HYDRATION_TIMEOUT_MS = 2000

// Every open page asks the change signal for itself, so a wallet where nothing
// happens still costs a request per page, chain and tick without this.
const QUIET_SIGNAL_INTERVAL_MS = 10_000

// The keystore asks for this on every seal and open. Registered here because
// the provider cannot import the vault, and every surface that opens material
// mounts this shell before its first operation.
setEngineKeySource(requireSessionMasterKey)

export type WebShellState =
    | 'resolving'
    | 'create-password'
    | 'passkey-setup'
    | 'found-wallets'
    | 'onboarding'
    | 'main'
    | 'approval-placeholder'
    | 'dapp-request'
    | 'error'

type UseWebAppShellResult = {
    shellState: WebShellState
    fcmToken: Nullable<string>
}

export const useWebAppShell = (): UseWebAppShellResult => {
    const { isInitialized, isUnlocked } = useVaultLockState()
    const isPasskeySetupPending = usePasskeySetupStore(state => state.isPending)
    const hydratePasskeySetup = usePasskeySetupStore(state => state.hydrate)
    const showOnboarding = useShowOnboarding()
    const hasAccounts = useHasAccounts()
    const { isOffered: isFoundWalletsOffered } = useFoundAccounts()
    const [isBootstrapped, setIsBootstrapped] = useState(false)
    const [hasBootstrapError, setHasBootstrapError] = useState(false)
    const [fcmToken, setFcmToken] = useState<Nullable<string>>(null)
    const bootstrapStarted = useRef(false)
    const platformInitStarted = useRef(false)
    // The toolbar popup (surface 'popup') can't receive a ?requestId query
    // param — chrome.action.openPopup() has no way to pass one — so unlike
    // the approval surface below, discovering a pending approval here (enable
    // OR sign: both open in the toolbar popup) means an async round-trip over
    // runtime messaging. null = still checking.
    const [hasPendingApproval, setHasPendingApproval] =
        useState<Nullable<boolean>>(null)
    const pendingApprovalCheckStarted = useRef(false)

    useEffect(() => {
        void hydratePasskeySetup()
    }, [hydratePasskeySetup])

    useEffect(() => {
        if (getSurface() !== 'popup' || pendingApprovalCheckStarted.current) {
            return
        }
        pendingApprovalCheckStarted.current = true
        void getCurrentApproval().then(approval => {
            setHasPendingApproval(approval !== null)
        })
    }, [])

    useEffect(() => {
        if (platformInitStarted.current) return
        platformInitStarted.current = true
        // Counterpart to the same line in the service worker entry point —
        // Metro resolves packages/*/src while esbuild resolves packages/*/dist,
        // so compare the two before blaming the backend.
        logger.info('Web shell config', {
            appEnvironment: config.appEnvironment,
            build: config.appBuildNumber || '(local)',
            integrityHeaderEnabled: config.webIntegrityBearerEnabled,
        })
        // Chrome's initialize() already Promise.allSettled's the three
        // services, so a single failing one cannot take the others down. Push
        // registration is deliberately not awaited (see PlatformInitResult) —
        // the token lands whenever it lands and then reaches the device store.
        void getProvider()
            .initialize()
            .then(({ notifications }) => {
                bindMigrationOutcomeSink()
                return notifications.then(({ token }) =>
                    setFcmToken(token ?? null),
                )
            })
            .catch(error => {
                logger.error('Web platform services init failed', { error })
            })
    }, [])

    useEffect(() => {
        if (!isUnlocked || bootstrapStarted.current) return
        bootstrapStarted.current = true
        const bootstrap = async (): Promise<void> => {
            // Mirrors native App.tsx:126-156 minus native-only branches
            // (push token, passkey autofill, splash): keystore first (needs
            // the unlocked master key), then the legacy check, then DB
            // through the offscreen proxy, then the sync service.
            await getKeystore().ready
            // The unlock re-sealed what the vault allowed; leftover
            // native-CryptoKey children re-mint here, before anything opens
            // material.
            const checkReport = await checkLegacyMaterial()
            if (checkReport.unrecoverable.length > 0) {
                logger.warn('Keystore records unrecoverable after unlock', {
                    ids: checkReport.unrecoverable,
                })
            }
            if (checkReport.reminted > 0) {
                logger.info('Keystore children re-minted', {
                    reminted: checkReport.reminted,
                })
            }
            // The offscreen document can't open the keystore, so it reads what
            // this records (quantum public keys) through the synced accounts store.
            await waitForStoreHydration(
                useAccountsStore,
                ACCOUNTS_HYDRATION_TIMEOUT_MS,
            )
            backfillAccountRecords()
            await reconcileIfOnlyPage(checkReport.unrecoverable.length)
            await initializeDatabase(getProvider().database)
            useDatabaseReadinessStore.getState().setReadiness('ready')
            await seedNativeAssets(getDatabase())
            await hydrateAccountChainStates()
            await settleCardSession()
            initializeSyncService({
                queryClient,
                stores: createSyncStorePorts(),
                chains: getProvider().chains,
                quietSignalIntervalMs: QUIET_SIGNAL_INTERVAL_MS,
                registerCompletionHandler: handler =>
                    broadcasterChainAdapters
                        .list()
                        .forEach(adapter =>
                            adapter.setOnConfirmedHandler(handler),
                        ),
            })
            setIsBootstrapped(true)
        }
        bootstrap().catch(error => {
            logger.error('Web shell bootstrap failed', { error })
            const { readiness, setReadiness } =
                useDatabaseReadinessStore.getState()
            if (readiness === 'pending') setReadiness('failed')
            setHasBootstrapError(true)
        })
    }, [isUnlocked])

    // Sync runs while a UI context is open AND the wallet is usable
    // (spec: "Sync service: runs while any UI context is open"). Closing the
    // popup kills this context (no AppState dance needed); locking stops it.
    useEffect(() => {
        if (!isBootstrapped || !isUnlocked || !hasAccounts) return
        getSyncService().start()
        return () => {
            getSyncService().stop()
        }
    }, [isBootstrapped, isUnlocked, hasAccounts])

    if (getSurface() === 'approval') {
        // The SW's approval bridge opens this popup at
        // approval.html?requestId=…; a requestId in the query string means
        // there's a real approval request to render. Any other
        // navigation into the approval surface (e.g. opened by hand) falls
        // back to the placeholder. This check stays ahead of the
        // resolving/create-password/error branches below — same as before
        // 'dapp-request' existed — so the approval surface never blocks on
        // full portfolio bootstrap to show either state.
        const requestId = new URLSearchParams(window.location.search).get(
            'requestId',
        )
        return {
            shellState: requestId ? 'dapp-request' : 'approval-placeholder',
            fcmToken,
        }
    }
    if (getSurface() === 'popup' && hasPendingApproval !== false) {
        // Overlaps the vault/bootstrap resolution below: both start out
        // 'resolving', so a popup with no pending approval isn't perceptibly
        // delayed by this check before falling through to the normal flow.
        if (hasPendingApproval === null)
            return { shellState: 'resolving', fcmToken }
        return { shellState: 'dapp-request', fcmToken }
    }
    if (hasBootstrapError) return { shellState: 'error', fcmToken }
    if (isInitialized === null || isUnlocked === null) {
        return { shellState: 'resolving', fcmToken }
    }
    if (!isInitialized) return { shellState: 'create-password', fcmToken }
    // Ahead of the bootstrap wait: bootstrap runs under the step, and the
    // session flag brings the step back after a lock mid-ceremony.
    if (isUnlocked && isPasskeySetupPending === null)
        return { shellState: 'resolving', fcmToken }
    if (isUnlocked && isPasskeySetupPending)
        return { shellState: 'passkey-setup', fcmToken }
    if (isUnlocked && !isBootstrapped)
        return { shellState: 'resolving', fcmToken }
    if (isUnlocked && isFoundWalletsOffered)
        return { shellState: 'found-wallets', fcmToken }
    // isInitialized && !isUnlocked never reaches here — VaultGate intercepts.
    return { shellState: showOnboarding ? 'onboarding' : 'main', fcmToken }
}
