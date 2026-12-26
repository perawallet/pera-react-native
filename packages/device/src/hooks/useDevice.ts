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

import { useCallback } from 'react'
import {
    getActiveLocale,
    isChainRefusedError,
    isNotFoundError,
    isPeraNetworkError,
    logger,
    withTimeout,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    networkTierForMode,
    type ChainId,
    type WalletMode,
} from '@perawallet/wallet-core-chain-contract'
import { useWalletDeployment } from '@perawallet/wallet-core-chain-shared'
import {
    toFiatCurrencyPreference,
    useCurrenciesStore,
} from '@perawallet/wallet-core-currencies'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { announceNewDevice } from '../registrations/deviceReplaced'
import { useRegisterDeviceMutation } from './useRegisterDeviceMutation'
import { usePushToken } from './usePushToken'
import {
    deviceIdForDeployment,
    deviceIdOriginFor,
    proofKeyIdOf,
    useDeviceStore,
    verifiedHardwareKeysOf,
} from '../store'
import { forgetDeviceSecret } from '../secret'
import { logEvent } from '../analytics/log'
import {
    isOnV3DevicesApi,
    registerDevice as registerDeviceEndpoint,
} from './endpoints'
import { isDeviceRegistrationV4Enabled } from './registrationApi'
import { sendRegistration } from './sendRegistration'
import { registrationChainOf } from '../registrations/registrationChain'
import {
    assertRegistrationMaySend,
    assertRegistrationMayStore,
    RegistrationsPausedError,
    resetRegistrationQueuesForTests,
    runInRegistrationQueue,
} from '../registrations/registrationQueue'
import { withoutNewestChain } from '../registrations/withoutNewestChain'
import type {
    DeviceAccountRegistration,
    DeviceRegistration,
    DeviceResponse,
} from '../models'

const MIGRATED_DEVICE_ID_REPLACED_EVENT = 'migrated_device_id_replaced'
const FORGET_SECRET_LIMIT_MS = 2000
const REPLACE_INTERVAL_MS = 24 * 60 * 60 * 1000

const noteMigratedIdReplaced = (
    deployment: WalletMode,
    reason: 'not_found' | 'device_secret',
): void => {
    useDeviceStore.getState().setDeviceIdOrigin(deployment, 'recreated')
    logEvent(MIGRATED_DEVICE_ID_REPLACED_EVENT, {
        network: networkTierForMode(deployment),
        reason,
    })
}

/**
 * The API returns 404 when the id we hold is unknown — it never auto-creates. A
 * stale id (env reset, device deleted server-side) heals by registering again
 * without one.
 */
const shouldRecreateDevice = (error: unknown): boolean => isNotFoundError(error)

/**
 * The API returns 400 when another device claimed this push token at the same
 * moment. The documented remedy is a retry, not a re-create: re-creating on
 * this race leaves a duplicate device row behind.
 */
const isPushTokenClaimedError = (error: unknown): boolean =>
    isPeraNetworkError(error) && error.status === 400

type RegisterDeviceResult = { createdNew: boolean }

/**
 * `accounts` is what the accepted request carried, after chain narrowing.
 * `refusal` is set when the backend accepted a create only with no accounts:
 * the device exists, but nothing was registered on it.
 */
type SubmitRegistrationResult = {
    response: DeviceResponse
    accounts: DeviceAccountRegistration[]
    refusal?: unknown
}

// Chains a deployment refused this session, left out of later registrations
// so each one doesn't pay a failing request first. A refusal names no chain,
// so only the chain whose removal let a request through is recorded; one the
// fallback dropped on the way is tried again next time. Deliberately kept
// until relaunch, not retried on foreground or reconnect: those re-fires would
// each pay the refusal again for a chain the backend rolls out by deploy.
const refusedChainsByDeployment = new Map<WalletMode, ReadonlySet<ChainId>>()

/**
 * Tests only — never call from production code. The queue and the map above are
 * module state, so without this a leaked, never-settled entry from one test (e.g.
 * one that fails before resolving its own mocked in-flight promise) silently
 * wedges every later test in the same file that registers on the same
 * deployment.
 */
export const clearRegistrationQueuesForTests = (): void => {
    resetRegistrationQueuesForTests()
    refusedChainsByDeployment.clear()
}

// A date in the future comes from a clock that was set back, and limits nothing.
const isWithinReplaceInterval = (replacedAt: Optional<number>): boolean => {
    if (replacedAt === undefined) return false
    const age = Date.now() - replacedAt
    return age >= 0 && age < REPLACE_INTERVAL_MS
}

/**
 * Drops a device whose secret cannot be saved, with all that belongs to it, and
 * asks for the registration that creates a new one. The user loses favorites
 * and price alerts, so it happens at most once a day per deployment, also over
 * restarts. Resolves to whether it replaced: not if the device was replaced or
 * healed while this waited for its turn. Not from inside the registration queue.
 */
export const replaceDevice = (deployment: WalletMode): Promise<boolean> => {
    const asked = useDeviceStore.getState()
    const id = deviceIdForDeployment(asked, deployment)
    const askedRegistration = asked.secretRegistration[deployment]
    const wasRefused = asked.refusedSecretDeployments.includes(deployment)
    return runInRegistrationQueue(deployment, async () => {
        const before = useDeviceStore.getState()
        if (id === null || deviceIdForDeployment(before, deployment) !== id) {
            return false
        }
        // Since the call the server took the secret, or a registration with it.
        const registration = before.secretRegistration[deployment]
        const isHealed =
            (registration !== askedRegistration &&
                registration !== 'awaitingProof') ||
            (wasRefused &&
                !before.refusedSecretDeployments.includes(deployment))
        const lastReplacement = before.deviceReplacedAt[deployment]
        if (isHealed || isWithinReplaceInterval(lastReplacement?.at)) {
            return false
        }
        before.setDeviceReplacedAt(deployment, {
            at: Date.now(),
            givenUpId: id,
        })
        // First the id: if the app stops here, no healthy id is left without
        // its secret.
        before.setDeviceID(deployment, null)
        let isGivenUp = false
        try {
            await withTimeout(
                forgetDeviceSecret(deployment, () => {
                    assertRegistrationMaySend(deployment)
                    // By now the secret may belong to the new device.
                    if (isGivenUp) throw new Error('Too late to forget')
                }),
                FORGET_SECRET_LIMIT_MS,
                'Forgetting the device secret',
            )
        } catch (error) {
            isGivenUp = true
            try {
                assertRegistrationMaySend(deployment)
            } catch (paused) {
                // The wipe deletes the device by its id.
                assertRegistrationMayStore(deployment)
                before.setDeviceID(deployment, id)
                before.setDeviceReplacedAt(deployment, lastReplacement)
                throw paused
            }
            logger.warn('The secret of a replaced device is still there', {
                deployment,
                error,
            })
        }
        before.forgetHardwareProofs(
            deployment,
            id,
            verifiedHardwareKeysOf(before, deployment).map(proofKeyIdOf),
        )
        if (deviceIdOriginFor(before, deployment) === 'migrated') {
            noteMigratedIdReplaced(deployment, 'device_secret')
        }
        before.requestRegistration()
        return true
    })
}

export const useDevice = () => {
    const deviceIDs = useDeviceStore(state => state.deviceIDs)
    const deployment = useWalletDeployment()
    const { pushToken } = usePushToken()
    const setDeviceID = useDeviceStore(state => state.setDeviceID)
    const deviceInfoService = getProvider().deviceInfo

    const { mutateAsync: register } = useRegisterDeviceMutation()

    // The API requires push_token, locale and app_version on every call;
    // there is no "omit to keep the stored value" path. A null token becomes
    // '' — see the id rule on `registerDevice` for why that is safe.
    //
    // A fiat, not the raw preference: the backend renders notifications in
    // fiat only, so a non-fiat preference would render USD anyway.
    const notificationCurrency = useCurrenciesStore(
        state => toFiatCurrencyPreference(state).preferredCurrency,
    )

    const buildPayload = useCallback(
        (accounts: DeviceAccountRegistration[]): DeviceRegistration => ({
            accounts,
            platform: deviceInfoService.getDevicePlatform(),
            pushToken: pushToken ?? '',
            // The backend renders every push in this locale, so it is the app's
            // language, not the phone's: they differ whenever the user picked one
            // in Settings.
            locale: getActiveLocale(),
            appVersion: deviceInfoService.getAppVersion(),
            currency: notificationCurrency,
            // Read live: the queued task may run after a mute toggle wrote the
            // store, and a render-scoped snapshot would send the stale set.
            mutedChainIds: useDeviceStore.getState().mutedChainIds,
        }),
        [deviceInfoService, pushToken, notificationCurrency],
    )

    /**
     * The single seam between this hook and the transport. Both write paths —
     * the id-less create and the id-carrying update — go through here so the
     * documented "400 → retry once" rule cannot drift between them: a 400 on
     * the create path is exactly the v1→v3 id transition (stale id 404s, the
     * id-less re-create then collides with the old row still holding this FCM
     * token) and without the retry there is no self-heal, only the same 400
     * on every reconnect and foreground for the life of the install.
     *
     * `targetDeployment` is passed explicitly rather than left to the mutation's
     * own `useWalletDeployment()`: this runs inside a queued task that may start long
     * after the call was enqueued, by which point the user may have switched
     * deployments. See `registerDevice`.
     *
     * Exactly one replay, and only for 400. Anything else — 404, 422, 5xx, a
     * dropped connection — propagates on the first failure; a chain refusal
     * then narrows the payload in `submitRegistration`.
     */
    const submitOnce = useCallback(
        async (
            targetDeployment: WalletMode,
            payload: DeviceRegistration,
        ): Promise<DeviceResponse> => {
            const send = () =>
                sendRegistration(targetDeployment, payload.id, () =>
                    register({ deployment: targetDeployment, data: payload }),
                )
            try {
                return await send()
            } catch (error) {
                if (!isPushTokenClaimedError(error)) throw error
                return send()
            }
        },
        [register],
    )

    /**
     * Beyond the single 400 replay in `submitOnce`, a chain refusal re-submits
     * without the newest chain until the backend accepts or only the oldest
     * chain is left, so one unknown chain never keeps the rest unregistered.
     * On an update, a refusal of that last chain propagates rather than
     * registering no accounts: every request replaces the device's whole
     * account list, so an empty one would unregister accounts the backend
     * already holds. An update whose accounts are all on chains the backend
     * doesn't serve does go out empty, since it holds nothing for those
     * chains to lose. A create has no list to lose, so it goes through with no
     * accounts: the device still needs an id, which every device-keyed
     * feature reads. The refusal comes back with that response so the caller
     * can save the id and still fail the attempt.
     */
    const submitRegistration = useCallback(
        async (
            targetDeployment: WalletMode,
            payload: DeviceRegistration,
        ): Promise<SubmitRegistrationResult> => {
            const refused =
                refusedChainsByDeployment.get(targetDeployment) ??
                new Set<ChainId>()
            // Filtered here as well as at serialization so the fallback below
            // never spends a request dropping a chain that wasn't being sent.
            let accounts = payload.accounts.filter(
                account =>
                    !refused.has(account.chainId) &&
                    registrationChainOf(
                        getProvider().chains,
                        account.chainId,
                        targetDeployment,
                    ) !== null,
            )
            let lastDropped: ReadonlySet<ChainId> = new Set()
            let emptyCreateRefusal: unknown
            // The v3 serializer drops every chain its API never carried.
            const carried = (sent: DeviceAccountRegistration[]) =>
                isDeviceRegistrationV4Enabled()
                    ? sent
                    : sent.filter(account => isOnV3DevicesApi(account.chainId))
            for (;;) {
                try {
                    const response = await submitOnce(targetDeployment, {
                        ...payload,
                        accounts,
                    })
                    if (emptyCreateRefusal !== undefined) {
                        // An accepted empty create proves nothing about its
                        // last chain, so that chain is tried again next time.
                        return {
                            response,
                            accounts: carried(accounts),
                            refusal: emptyCreateRefusal,
                        }
                    }
                    if (lastDropped.size > 0) {
                        refusedChainsByDeployment.set(
                            targetDeployment,
                            new Set([...refused, ...lastDropped]),
                        )
                    }
                    return { response, accounts: carried(accounts) }
                } catch (error) {
                    // One refused chain rejects the whole registration, so it
                    // would otherwise keep every other chain's accounts
                    // unregistered too.
                    if (!isChainRefusedError(error)) throw error
                    let narrowed = withoutNewestChain(accounts)
                    if (
                        narrowed === null &&
                        payload.id === undefined &&
                        accounts.length > 0
                    ) {
                        emptyCreateRefusal = error
                        narrowed = []
                    }
                    if (narrowed === null) throw error
                    const kept = new Set(narrowed.map(each => each.chainId))
                    lastDropped = new Set(
                        accounts
                            .map(each => each.chainId)
                            .filter(chainId => !kept.has(chainId)),
                    )
                    accounts = narrowed
                }
            }
        },
        [submitOnce],
    )

    // The one place that ever issues an id-less POST. Persists the id it gets
    // back immediately. Only one of these can be in flight per deployment at a
    // time — not because of any lock here, but because every caller reaches
    // this through `runInRegistrationQueue` (see `registerDevice`), which chains
    // one task at a time per deployment. A late-arriving write here can only
    // ever land in its own, still-current slot.
    const createDeviceForDeployment = useCallback(
        async (
            targetDeployment: WalletMode,
            accounts: DeviceAccountRegistration[],
        ): Promise<string> => {
            const {
                response: result,
                accounts: registered,
                refusal,
            } = await submitRegistration(
                targetDeployment,
                buildPayload(accounts),
            )
            if (!result.id) {
                // Storing null would report this registration as healed while
                // useIsDeviceRegistrationPending stays true forever. Fail the
                // attempt instead so the reconnect/foreground retry re-runs it.
                throw new Error('Device create response carried no id')
            }
            assertRegistrationMayStore(targetDeployment)
            await announceNewDevice(targetDeployment, result.id)
            assertRegistrationMayStore(targetDeployment)
            setDeviceID(targetDeployment, result.id)
            useDeviceStore
                .getState()
                .setRegisteredAccounts(targetDeployment, registered)
            // The id is kept, but nothing was registered on it: fail the
            // attempt so the registration stays pending and the retry, now an
            // update, sends the accounts again.
            if (refusal !== undefined) throw refusal
            return result.id
        },
        [buildPayload, submitRegistration, setDeviceID],
    )

    /** Registers `accounts` against a known device id. */
    const registerWithId = useCallback(
        async function registerAgainst(
            targetDeployment: WalletMode,
            id: string,
            accounts: DeviceAccountRegistration[],
        ): Promise<RegisterDeviceResult> {
            try {
                const { accounts: registered } = await submitRegistration(
                    targetDeployment,
                    { ...buildPayload(accounts), id },
                )
                assertRegistrationMayStore(targetDeployment)
                useDeviceStore
                    .getState()
                    .setRegisteredAccounts(targetDeployment, registered)
                return { createdNew: false }
            } catch (error) {
                // Anything that isn't a stale id — 422 validation, 401, an
                // unexpected 4xx — propagates untouched. Retrying a malformed
                // payload cannot fix it, and re-creating would hide the bug
                // behind a duplicate device.
                if (!shouldRecreateDevice(error)) throw error
                const staleId = deviceIdForDeployment(
                    useDeviceStore.getState(),
                    targetDeployment,
                )
                if (staleId !== id) {
                    // Another window replaced the device. With no id yet, it
                    // is still registering the new one: a later retry finds it.
                    if (staleId === null) throw error
                    return registerAgainst(targetDeployment, staleId, accounts)
                }
                // Read live from the store rather than a subscribed snapshot:
                // the origin is only needed at recreate time, and subscribing
                // would rebuild this callback on every unrelated origin flip.
                const isReplacingMigratedId =
                    deviceIdOriginFor(
                        useDeviceStore.getState(),
                        targetDeployment,
                    ) === 'migrated'
                try {
                    await createDeviceForDeployment(targetDeployment, accounts)
                } finally {
                    // A create refused on its only chain saves the new id and
                    // still throws, so the bookkeeping runs on the stored id,
                    // not on the create resolving.
                    // No id at all means the wallet was wiped meanwhile.
                    const newId = deviceIdForDeployment(
                        useDeviceStore.getState(),
                        targetDeployment,
                    )
                    const isIdReplaced = newId !== null && newId !== staleId
                    if (isReplacingMigratedId && isIdReplaced) {
                        noteMigratedIdReplaced(targetDeployment, 'not_found')
                    }
                }
                // Replacing a migrated id orphans its device-keyed server
                // state (Discover favorites, price alerts, banner
                // dismissals) — no reconciliation endpoint exists yet,
                // so the loss is only made observable here.
                //
                // No in-flight guard is needed: every registration is chained
                // through `runInRegistrationQueue`, so only one task per deployment
                // runs at a time and this recreate cannot be superseded while
                // it is in flight (see `registerDevice`).
                //
                // `reason` is always `not_found` here:
                // `shouldRecreateDevice` matches 404 only, because a 400 is a
                // push-token race that must be retried rather than re-created
                // (see `isPushTokenClaimedError`). A 400 therefore never
                // reaches this branch and never replaces an id.
                return { createdNew: true }
            }
        },
        [buildPayload, submitRegistration, createDeviceForDeployment],
    )

    /**
     * Single-attempt registration. `createdNew` tells callers whether this
     * attempt created a fresh device record (no prior id, or a 404 recreate)
     * versus updating an existing one.
     *
     * **Once an id exists we always send it.** The API mints a brand-new device for
     * every id-less call carrying an empty push token, so the only id-less
     * call is the first registration on a device whose FCM token hasn't
     * arrived (or was denied) — and the returned id is persisted immediately,
     * which bounds that to one *per deployment*, even under concurrent callers
     * from different components.
     *
     * Reads the device id from the store directly at call time rather than
     * from a render-scoped selector: a fresh id can land in the store between
     * when this component last rendered and when this call actually runs. A
     * stale render-scoped id would send a second call down the id-less branch
     * and mint a second device row even though the store already holds one.
     *
     * No transport-level retry. ky's shared pera client leaves `retry.methods`
     * at its default (`get`/`put`/`head`/`delete`/`options`/`trace`) and the
     * API takes updates as a `POST`, so a 5xx or a dropped
     * connection here fails on its first attempt. That is deliberate:
     * `peraRetryConfig` is shared by every pera-backend POST, swap submission
     * included, so `'post'` must not be added to it. Registration is
     * best-effort — `useDeviceRegistration` re-fires on reconnect and
     * foreground, and `useIsDeviceRegistrationPending` keeps reporting until
     * one attempt lands. The single 400 retry in `submitOnce` is
     * different in kind: it is a documented write race, and ky would not
     * retry a 400 for any method anyway.
     *
     * The whole attempt — id read included — runs inside `runInRegistrationQueue`
     * (module scope), so two calls for the same deployment never run
     * concurrently: the second always sees whatever the first left behind,
     * whether that's a freshly minted id or a corrective write superseding an
     * earlier one still in flight.
     *
     * `targetDeployment` is captured at *enqueue* time and threaded all the way
     * to the transport. The queued task can start up to one request timeout
     * after the call was made, and the user may have switched deployments in
     * between: re-reading the deployment inside the task would read this
     * deployment's device id, POST it to the *other* deployment's backend
     * (unknown id → 404 → re-create) and then write that foreign id back into
     * this deployment's store slot, pointing both at one device row.
     */
    const registerDevice = useCallback(
        (
            accounts: DeviceAccountRegistration[],
        ): Promise<RegisterDeviceResult> => {
            const targetDeployment = deployment
            return runInRegistrationQueue(targetDeployment, async () => {
                const currentDeviceId = deviceIdForDeployment(
                    useDeviceStore.getState(),
                    targetDeployment,
                )

                if (!currentDeviceId) {
                    await createDeviceForDeployment(targetDeployment, accounts)
                    return { createdNew: true }
                }

                return registerWithId(
                    targetDeployment,
                    currentDeviceId,
                    accounts,
                )
            })
        },
        [deployment, createDeviceForDeployment, registerWithId],
    )

    /**
     * Detach the push token from the device record on a specific deployment so
     * the server stops pushing to one we've moved away from. Best-effort:
     * any failure is swallowed (incl. 404 when the device was already deleted
     * server-side), except a pause.
     *
     * Routed via the raw endpoint so we hit the *target* deployment's URL rather
     * than `useWalletDeployment()`'s current value, which has already advanced by the
     * time this fires. Carrying `id` is what makes `pushToken: ''` clear that
     * device instead of minting a new one. `accounts` is `[]` so this can't
     * overwrite the old deployment's account list with the new one's.
     *
     * Queued like every registration: sent on its own, it could land after the
     * registration of a user who switched straight back, or before one still in
     * flight, and leave the device without a token or with one it should not have.
     */
    const clearDevicePushToken = useCallback(
        async (targetDeployment: WalletMode) => {
            try {
                await runInRegistrationQueue(targetDeployment, async () => {
                    const id = deviceIdForDeployment(
                        useDeviceStore.getState(),
                        targetDeployment,
                    )
                    if (!id) return
                    await sendRegistration(targetDeployment, id, () =>
                        registerDeviceEndpoint(targetDeployment, {
                            ...buildPayload([]),
                            id,
                            pushToken: '',
                        }),
                    )
                })
            } catch (error) {
                // Best-effort otherwise.
                if (error instanceof RegistrationsPausedError) throw error
            }
        },
        [buildPayload],
    )

    return {
        deviceIDs,
        setDeviceID,
        registerDevice,
        clearDevicePushToken,
    }
}
