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
    parseTypedJson,
    stringifyTypedJson,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { broadcasterChainAdapters } from '@perawallet/wallet-core-signing'
import { useSettingsStore } from '@perawallet/wallet-core-settings'
import {
    backfillAccountRecords,
    hydrateAccountChainStates,
    useAccountsStore,
} from '@perawallet/wallet-core-accounts'
import {
    getProvider,
    KeystoreHydrationError,
    runKeystoreMaintenance,
    usePeraProvider,
} from '@perawallet/wallet-extension-provider'
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import type { Persister } from '@tanstack/react-query-persist-client'
import { brand } from './brand'
import { queryClient } from './providers/queryClient'
import { keystoreMaintenanceDependencies } from './bootstrap/keystore-maintenance'
import { updateQueryHeaders } from './bootstrap/query-headers'
import { waitForStoreHydration } from './bootstrap/waitForStoreHydration'
import { resolveLocale } from './i18n/resolveLocale'
import { i18n } from './i18n'

/**
 * 'keystore' means hydration refused undecodable wallet records — retrying
 * cannot succeed and the UI must say so instead of a generic "try again".
 */
export type AppInitError = 'keystore' | 'generic'

export type UseAppBootstrapResult = {
    bootstrapped: boolean
    persister: Optional<Persister>
    initError: Nullable<AppInitError>
    /** An app update is migrating the local database, which can take a while. */
    isUpdatingData: boolean
    retryBootstrap: () => void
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

// Runs after rehydration, behind the bootstrapped splash gate, so switching
// language never causes a visible flash. A saved language the brand no longer
// offers falls through resolveLocale's chain. Timing out leaves `language` at
// the store's default ('system'), which just means a saved override is missed
// for this one launch, never a hang.
const syncLanguagePreference = async (): Promise<void> => {
    await waitForStoreHydration(useSettingsStore, STORE_HYDRATION_TIMEOUT_MS)
    const { language } = useSettingsStore.getState()
    const effectiveLocale = resolveLocale(
        language,
        getProvider().deviceInfo.getDeviceLocales(),
        new Set(brand.locales),
    )
    if (effectiveLocale !== i18n.language) {
        await i18n.changeLanguage(effectiveLocale)
    }
}

export const useAppBootstrap = (): UseAppBootstrapResult => {
    const [persister, setPersister] = useState<Persister>()
    const [bootstrapped, setBootstrapped] = useState(false)
    const [initError, setInitError] = useState<Nullable<AppInitError>>(null)
    const [isUpdatingData, setIsUpdatingData] = useState(false)
    const [retryNonce, setRetryNonce] = useState(0)
    const provider = usePeraProvider()

    const retryBootstrap = () => {
        setInitError(null)
        setRetryNonce(nonce => nonce + 1)
    }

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
                // Awaits crash reporting, remote config, analytics and SSL
                // pinning, which the calls below depend on. Push registration
                // is not awaited; the placeholder Firebase service has no token.
                await provider.initialize()

                // do startup hydration and setup in parallel to speed up time
                // to interactive. Keystore/database failures must fail the whole
                // bootstrap.
                //
                // A throw here (an unreadable master key) deliberately fails
                // bootstrap: the alternative is presenting an empty wallet,
                // which is what prompts users to wipe and re-onboard on top of
                // keys that were still on disk.
                const keystoreBranch = runKeystoreMaintenance(
                    keystoreMaintenanceDependencies,
                )
                    .then(({ repair, passkeySplit, failedDecodeIds }) => {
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
                    // Lifted now rather than at the backstop, or the message
                    // explaining the wait stays hidden behind the splash.
                    onUpgradeStart: () => {
                        setIsUpdatingData(true)
                        hideSplash()
                    },
                }).then(() => seedNativeAssets(getDatabase()))

                const languageBranch = syncLanguagePreference().catch(err =>
                    logger.error('Language preference sync failed', {
                        error: err,
                    }),
                )

                // Bounded, so a store that never rehydrates boots on defaults.
                const accountsBranch = waitForStoreHydration(
                    useAccountsStore,
                    STORE_HYDRATION_TIMEOUT_MS,
                )

                await Promise.all([
                    keystoreBranch,
                    databaseBranch,
                    languageBranch,
                    accountsBranch,
                ])

                // Needs the hydrated keystore and accounts store, both awaited above.
                backfillAccountRecords()

                // Runs before the splash lifts so signing never reads an unhydrated slice.
                await hydrateAccountChainStates()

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

                const reactQueryPersistor = createAsyncStoragePersister({
                    storage: provider.keyValueStorage,
                    serialize: stringifyTypedJson,
                    deserialize: parseTypedJson,
                })

                setPersister(reactQueryPersistor)

                setBootstrapped(true)
            } catch (err) {
                logger.error('App bootstrap failed', { error: err })
                setInitError(
                    err instanceof KeystoreHydrationError
                        ? 'keystore'
                        : 'generic',
                )
            } finally {
                // Deferred two frames so the initial layout lands before the
                // native splash goes away.
                //
                // The timer is a backstop, not a duplicate: rAF does not fire
                // while the app is producing no frames, so a cold start that
                // begins in the background (iOS prewarming) would otherwise sit
                // on the splash until the user foregrounds it. `setTimeout`
                // fires regardless. Whichever runs first wins; `hideSplash` is
                // idempotent.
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
        initError,
        isUpdatingData,
        retryBootstrap,
    }
}
