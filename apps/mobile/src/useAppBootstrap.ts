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

import { useEffect, useState } from 'react'
import * as SplashScreen from 'expo-splash-screen'
import { seedNativeAssets } from '@perawallet/wallet-core-assets'
import {
    createSyncStorePorts,
    initializeSyncService,
} from '@perawallet/wallet-core-background'
import {
    initializeDatabase,
    getDatabase,
} from '@perawallet/wallet-core-database'
import {
    logger,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    readRemoteConfigWithOverrides,
    RemoteConfigKeys,
    useRemoteConfigStore,
} from '@perawallet/wallet-core-remote-config'
import { broadcasterChainAdapters } from '@perawallet/wallet-core-signing'
import { useSettingsStore } from '@perawallet/wallet-core-settings'
import {
    backfillAccountRecords,
    hydrateAccountChainStates,
    reconcileAccountsAndKeys,
    useAccountsStore,
} from '@perawallet/wallet-core-accounts'
import {
    canOpenReplacementKeystore,
    getProvider,
    KeystoreHydrationError,
    KeystoreMasterKeyError,
    runKeystoreMaintenance,
    usePeraProvider,
} from '@perawallet/wallet-extension-provider'
import type { Persister } from '@tanstack/react-query-persist-client'
import { useHasStalled } from '@hooks/useHasStalled'
import { restartApp } from '@utils/restartApp'
import { queryClient } from './providers/QueryProvider'
import { createQueryCachePersister } from './providers/query-cache-persister'
import { databaseRecovery } from './bootstrap/databaseRecovery'
import { keystoreMaintenanceDependencies } from './bootstrap/keystore-maintenance'
import { runPasskeyAutofillBootstrap } from './bootstrap/passkey-autofill'
import { bindMigrationOutcomeSink } from './bootstrap/migration-outcome-sink'
import { updateQueryHeaders } from './bootstrap/query-headers'
import { requireNewPinIfLost } from './bootstrap/requireNewPinIfLost'
import { settleCardSession } from './bootstrap/settleCardSession'
import { waitForStoreHydration } from './bootstrap/waitForStoreHydration'
import { getEffectiveSupportedLocales } from './i18n/effectiveLocales'
import { resolveLocale } from './i18n/locales'
import { i18n } from './i18n'

/**
 * 'keystore' means the wallet's keys cannot be opened: hydration refused
 * undecodable records, or the master key is unreadable. Retrying usually
 * cannot succeed (a locked device is the exception), so the UI must say so
 * instead of a generic "try again".
 *
 * 'keystore-missing' means the master key is gone from an iPhone's Keychain, so
 * the user may also carry on with a second, empty keystore.
 *
 * 'stalled' means a step has not settled within the limit. It clears if the
 * step still finishes.
 */
export type AppInitError =
    | 'keystore'
    | 'keystore-locked'
    | 'keystore-missing'
    | 'generic'
    | 'stalled'

// A master key that is only locked reads once the device is unlocked, so that
// case gets copy that points to Retry instead of to support.
const initErrorFor = (err: unknown): AppInitError => {
    if (canOpenReplacementKeystore(err)) return 'keystore-missing'
    if (err instanceof KeystoreMasterKeyError) {
        return err.reason === 'locked' ? 'keystore-locked' : 'keystore'
    }
    return err instanceof KeystoreHydrationError ? 'keystore' : 'generic'
}

export type UseAppBootstrapResult = {
    bootstrapped: boolean
    persister: Optional<Persister>
    fcmToken: Nullable<string>
    initError: Nullable<AppInitError>
    /** An app update is migrating the local database, which can take a while. */
    isUpdatingData: boolean
    retryBootstrap: () => void
    /** Dismisses 'stalled' until the running step passes the limit again. */
    keepWaiting: () => void
}

// Ceiling on how long the splash may stay up once bootstrap has finished, for
// the case where no frames are being produced and the rAF pair never runs. Long
// enough that a foreground start always hides on the frame path instead.
const SPLASH_HIDE_BACKSTOP_MS = 1000

// Armed when bootstrap starts, so an init step that never settles still drops
// the splash onto the loading view instead of leaving the user on it forever.
const SPLASH_HARD_BACKSTOP_MS = 10_000

// Ceiling on the wait for store rehydration; see waitForStoreHydration for why
// an unguarded wait can hang forever.
const STORE_HYDRATION_TIMEOUT_MS = 2000

const resolveEffectiveLocale = (): string => {
    // Reads the same dev-override layer `useRemoteConfig()` applies, via the
    // store's non-reactive getState — a flag flipped in the Feature Flags
    // screen has to survive the next cold start, and bootstrap runs outside
    // render so it can't call the hook.
    const remoteConfig = readRemoteConfigWithOverrides(
        getProvider().remoteConfig,
        useRemoteConfigStore.getState().configOverrides,
    )
    const isLanguageSelectionEnabled = remoteConfig.getBooleanValue(
        RemoteConfigKeys.enable_language_selection,
        false,
    )
    const activeLocalesRaw = remoteConfig.getStringValue(
        RemoteConfigKeys.active_locales,
        '',
    )
    const effectiveSupportedLocales = getEffectiveSupportedLocales(
        isLanguageSelectionEnabled,
        activeLocalesRaw,
    )
    const { language } = useSettingsStore.getState()
    const deviceLocales = getProvider().deviceInfo.getDeviceLocales()
    return resolveLocale(language, deviceLocales, effectiveSupportedLocales)
}

// Runs after rehydration, behind the bootstrapped splash gate, so switching
// language never causes a visible flash (design doc §4.4). Unlike
// i18n/index.ts's import-time BASE_LOCALE default, Remote Config has
// already been fetched, or its bounded fetch has fallen back to cached values,
// by the time this runs (provider.initialize() above awaits it) — so this is the one place real locale resolution happens, for
// every user, not just ones with a saved override. A saved override that
// falls outside the currently-effective set (Remote Config rolled back, or
// that locale deactivated) correctly falls through resolveLocale's chain
// back to en, via resolveEffectiveLocale re-validating it every run.
// Timing out leaves `language` at the store's default ('system'), which just
// means a saved override is missed for this one launch — never a hang.
const syncLanguagePreference = async (): Promise<void> => {
    await waitForStoreHydration(useSettingsStore, STORE_HYDRATION_TIMEOUT_MS)
    const effectiveLocale = resolveEffectiveLocale()
    if (effectiveLocale !== i18n.language) {
        await i18n.changeLanguage(effectiveLocale)
    }
}

// Cold start is the only place the launch preference is applied.
// Running it here — inside the bootstrap gate, before the splash lifts — means
// no visible flash of a non-pinned account. Deep links land strictly later,
// from mounted UI, so a notification tap still wins for that session.
const applyLaunchAccountPreference = async (): Promise<void> => {
    await waitForStoreHydration(useAccountsStore, STORE_HYDRATION_TIMEOUT_MS)
    useAccountsStore.getState().applyLaunchAccountPreference()
}

export const useAppBootstrap = (): UseAppBootstrapResult => {
    const [persister, setPersister] = useState<Persister>()
    const [bootstrapped, setBootstrapped] = useState(false)
    const [fcmToken, setFcmToken] = useState<Nullable<string>>(null)
    const [initError, setInitError] = useState<Nullable<AppInitError>>(null)
    const [isUpdatingData, setIsUpdatingData] = useState(false)
    const [isLanguageSettled, setIsLanguageSettled] = useState(false)
    const [retryNonce, setRetryNonce] = useState(0)
    const [waitNonce, setWaitNonce] = useState(0)
    const provider = usePeraProvider()

    // A database upgrade can take minutes, and restarting would interrupt it.
    const hasStalled = useHasStalled(
        !bootstrapped && initError === null && !isUpdatingData,
        waitNonce,
    )

    const retryBootstrap = () => {
        // Keystore files are checked and opened once per process.
        if (hasStalled || initError === 'keystore') {
            restartApp()
            return
        }
        setInitError(null)
        setRetryNonce(nonce => nonce + 1)
    }

    const keepWaiting = () => setWaitNonce(nonce => nonce + 1)

    useEffect(() => {
        if (bootstrapped) {
            return
        }

        const runBootstrap = async () => {
            let splashHidden = false
            const hideSplash = () => {
                if (splashHidden) return
                splashHidden = true
                void SplashScreen.hideAsync()
            }
            setTimeout(hideSplash, SPLASH_HARD_BACKSTOP_MS)

            try {
                // Crash reporting is ready once this returns, which is all the
                // keystore and the database need. The Remote Config wait inside
                // it can last seconds on a bad network, so they run meanwhile.
                const initializing = provider.initialize()

                // do startup hydration and setup in parallel to speed up time
                // to interactive. Keystore/database failures must fail the whole
                // bootstrap.
                //
                // A throw here (an unreadable master key) deliberately fails
                // bootstrap: the alternative is presenting an empty wallet,
                // which is what prompts users to wipe and re-onboard on top of
                // keys that were still on disk.
                let undecodableKeyRecordCount = 0
                const keystoreBranch = runKeystoreMaintenance(
                    keystoreMaintenanceDependencies,
                )
                    .then(({ repair, passkeySplit, failedDecodeIds }) => {
                        undecodableKeyRecordCount = failedDecodeIds.length
                        if (failedDecodeIds.length > 0) {
                            // Non-fatal this session, but these exact records
                            // will fail the strict hydration at the next cold
                            // start — surface them while the app still boots.
                            logger.error(
                                'Keystore reconcile skipped undecodable records',
                                { recordIds: failedDecodeIds },
                            )
                        }
                        if (repair.repaired > 0 || repair.failed > 0) {
                            logger.info('Quantum key material repaired', repair)
                        }
                        if (passkeySplit.failed.length > 0) {
                            // Hidden from the Android chooser until a later
                            // launch splits them; the pass retries every launch.
                            logger.warn('Passkey credentials left flat', {
                                credentialIds: passkeySplit.failed,
                            })
                        }
                    })
                    .catch(err => {
                        logger.error('Keystore hydration failed', {
                            error: err,
                        })
                        throw err
                    })

                const databaseBranch = initializeDatabase(provider.database, {
                    recovery: databaseRecovery,
                    // Lifted rather than left to the backstop, or the message
                    // explaining the wait stays hidden behind the splash. Only
                    // once the language can resolve, or it would change on screen.
                    onUpgradeStart: () => {
                        setIsUpdatingData(true)
                        void initializing.then(hideSplash, hideSplash)
                    },
                })
                    .then(() => seedNativeAssets(getDatabase()))
                    .finally(() => setIsUpdatingData(false))

                // A branch that fails during the wait is reported by the
                // Promise.all below, after the outcome sink is bound.
                void Promise.allSettled([keystoreBranch, databaseBranch])

                // Push registration is not part of this wait: it is bounded at
                // several seconds and nothing in bootstrap needs the token, so
                // it lands whenever it lands.
                const { notifications } = await initializing
                bindMigrationOutcomeSink()
                void notifications.then(({ token }) =>
                    setFcmToken(token ?? null),
                )

                // After the wait: a capability in Remote Config can turn it off.
                // Not awaited: nothing below reads its result, it re-runs
                // from usePasskeyAutofillLifecycle anyway, and its Keychain
                // read and OS credential-store callbacks have no bound, so
                // awaiting it could hold the app on the loading view forever.
                void runPasskeyAutofillBootstrap().catch(err =>
                    logger.error('Passkey autofill bootstrap failed', {
                        error: err,
                    }),
                )

                const languageBranch = syncLanguagePreference().catch(err =>
                    logger.error('Language preference sync failed', {
                        error: err,
                    }),
                )
                void languageBranch.then(() => setIsLanguageSettled(true))

                const launchAccountBranch =
                    applyLaunchAccountPreference().catch(err =>
                        logger.error('Launch account preference failed', {
                            error: err,
                        }),
                    )

                await Promise.all([
                    keystoreBranch,
                    databaseBranch,
                    languageBranch,
                    launchAccountBranch,
                ])

                // Needs the keystore's layout migrations, awaited above.
                await requireNewPinIfLost()

                // Needs the hydrated keystore and accounts store, both awaited above.
                backfillAccountRecords()

                // Never rejects: a pass that defers or fails leaves the app booting.
                await reconcileAccountsAndKeys({ undecodableKeyRecordCount })

                // Runs before the splash lifts so signing never reads an unhydrated slice.
                await hydrateAccountChainStates()

                // Before any card screen can read a session.
                await settleCardSession()

                initializeSyncService({
                    queryClient,
                    stores: createSyncStorePorts(),
                    chains: getProvider().chains,
                    registerCompletionHandler: handler =>
                        broadcasterChainAdapters
                            .list()
                            .forEach(adapter =>
                                adapter.setOnConfirmedHandler(handler),
                            ),
                })

                updateQueryHeaders()

                setPersister(
                    createQueryCachePersister(provider.keyValueStorage),
                )

                setBootstrapped(true)
            } catch (err) {
                logger.error('App bootstrap failed', { error: err })
                setInitError(initErrorFor(err))
            } finally {
                // Deferred so the initial layout lands before the native splash
                // goes away. Two frames is what that actually needs; the
                // previous flat 200ms charged every cold start the full delay
                // however fast the first paint was.
                //
                // The timer is a backstop, not a duplicate: rAF does not fire
                // while the app is producing no frames, so a cold start that
                // begins in the background — push-launched, or iOS prewarming —
                // would otherwise sit on the splash until the user foregrounds
                // it. `setTimeout` fires regardless, which is the one property
                // the old code had and this must not lose. Whichever runs first
                // wins; `hideSplash` is idempotent.
                requestAnimationFrame(() => {
                    requestAnimationFrame(hideSplash)
                })
                setTimeout(hideSplash, SPLASH_HIDE_BACKSTOP_MS)
            }
        }

        void runBootstrap()
    }, [bootstrapped, provider, retryNonce])

    return {
        bootstrapped,
        persister,
        fcmToken,
        initError: initError ?? (hasStalled ? 'stalled' : null),
        // Android shows the loading view from the start, so text shown any
        // earlier would switch language on screen.
        isUpdatingData: isUpdatingData && isLanguageSettled,
        retryBootstrap,
        keepWaiting,
    }
}
