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

import { useEffect } from 'react'
import { AppState } from 'react-native'
import {
    getPasskeyAnchorSeedIds,
    useAccountsStore,
} from '@perawallet/wallet-core-accounts'
import { generatePasskeyMainKey } from '@perawallet/wallet-core-kms'
import {
    bootstrapPasskeyAutofill,
    passkeysQueryKeyRoot,
    type PasskeyAutofillService,
} from '@perawallet/wallet-core-passkeys'
import {
    getKeystoreStore,
    getProvider,
    reconcileKeystore,
    isReplacementKeystore,
} from '@perawallet/wallet-extension-provider'
import { logger, type Optional } from '@perawallet/wallet-core-shared'
import { queryClient } from '@providers/queryClient'

const PASSKEY_INTENT_ACTIONS = {
    getPasskeyAction: 'com.algorand.perarn.passkeyautofill.GET_PASSKEY',
    createPasskeyAction: 'com.algorand.perarn.passkeyautofill.CREATE_PASSKEY',
}

const getService = (): Optional<PasskeyAutofillService> => {
    const provider = getProvider() as unknown as {
        passkeyAutofill?: PasskeyAutofillService
    }
    return provider.passkeyAutofill
}

/**
 * Runs the passkey autofill bootstrap. Safe to call multiple times — the
 * package serializes overlapping invocations into a single in-flight run.
 * Does nothing while the `liquidAuth` capability is off.
 */
const configurePasskeyAutofill = async (): Promise<void> => {
    // The native side reads only the first keystore, and publishing this one's
    // key would overwrite its copy of the older key, the last one there may be.
    if (isReplacementKeystore()) return
    // Read at call time: this runs outside React, on cold start and on every refresh.
    const { chains } = getProvider()
    if (!chains.list().some(({ id }) => chains.capabilities(id).liquidAuth)) {
        return
    }
    const service = getService()
    if (!service) {
        logger.warn(
            'Provider missing passkeyAutofill extension; skipping bootstrap',
        )
        return
    }

    await bootstrapPasskeyAutofill({
        service,
        intentActions: PASSKEY_INTENT_ACTIONS,
        getPasskeyAnchorSeedIds,
        // `background` only: a cold start still reading `unknown` must refresh.
        isAppInBackground: () =>
            getProvider().appLifecycle.getCurrentState() === 'background',
        mintPasskeyMainKey: (seedKeyId, entropyChildId) =>
            generatePasskeyMainKey(
                getProvider().key.store,
                seedKeyId,
                entropyChildId,
            ),
    })
}

let activeRefresh: Optional<Promise<void>>
let refreshRequested = false
let hasColdStartRun = false

export const runPasskeyAutofillBootstrap = (): Promise<void> => {
    hasColdStartRun = true
    refreshRequested = true
    if (activeRefresh) return activeRefresh

    activeRefresh = (async () => {
        try {
            while (refreshRequested) {
                refreshRequested = false
                await configurePasskeyAutofill()
            }
        } finally {
            activeRefresh = undefined
        }
    })()
    return activeRefresh
}

/**
 * Re-bootstraps on keystore store changes (the first cold-start bootstrap can
 * run before hydration populates the seed key), on foreground return (the user
 * may have enabled the credential provider in settings), and when the native
 * side reports a passkey registered or authenticated.
 */
export const usePasskeyAutofillLifecycle = (): void => {
    useEffect(() => {
        const service = getService()
        if (!service) return

        const refreshBootstrap = () => {
            // Until the cold-start run, Remote Config may be unread and the
            // capability would show its build default. That run covers this one.
            if (!hasColdStartRun) return
            runPasskeyAutofillBootstrap().catch(err =>
                logger.error(err as Error, {
                    step: 'passkeyAutofillRefresh',
                }),
            )
        }

        const handleRefresh = () => {
            // Keys the credential provider wrote to MMKV out-of-process must be
            // pulled into the reactive store, or Settings misses them until a cold start.
            reconcileKeystore()
                .then(({ failedIds }) => {
                    if (failedIds.length > 0) {
                        // Skipped this session, but the strict hydration will
                        // fail on these exact records at the next cold start.
                        logger.error(
                            'Passkey autofill reconcile skipped undecodable records',
                            { recordIds: failedIds },
                        )
                    }
                })
                .catch(err =>
                    logger.error(err as Error, {
                        step: 'passkeyAutofillReconcile',
                    }),
                )
            // iOS lists passkeys from this query alone, and its provider stamps
            // last-use out-of-process, so the cached rows go stale on return.
            void queryClient.invalidateQueries({
                queryKey: passkeysQueryKeyRoot,
            })
            refreshBootstrap()
        }

        // Re-run whenever the number of keystore keys changes — covers the
        // hydration race (keys arrive after the first bootstrap) and wallets
        // imported after launch. Status-only updates are ignored.
        let lastKeyCount = getKeystoreStore().state.keys.length
        const keystoreSub = getKeystoreStore().subscribe(() => {
            const nextCount = getKeystoreStore().state.keys.length
            if (nextCount !== lastKeyCount) {
                lastKeyCount = nextCount
                handleRefresh()
            }
        })
        const accountsUnsubscribe = useAccountsStore.subscribe(
            (state, previous) => {
                // Only the registration parent depends on accounts.
                if (state.accounts !== previous.accounts) refreshBootstrap()
            },
        )
        const hydrationUnsubscribe =
            useAccountsStore.persist.onFinishHydration(handleRefresh)

        const appStateSub = AppState.addEventListener('change', state => {
            if (state === 'active') handleRefresh()
        })

        const addedSub = service.onPasskeyAdded(handleRefresh)
        const authedSub = service.onPasskeyAuthenticated(handleRefresh)

        return () => {
            keystoreSub.unsubscribe()
            accountsUnsubscribe()
            hydrationUnsubscribe()
            appStateSub.remove()
            addedSub.remove()
            authedSub.remove()
        }
    }, [])
}
