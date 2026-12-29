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

import type { WalletMode } from '@perawallet/wallet-core-chain-contract'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    type AppError,
    deferToNextCycle,
    isConnectivityError,
    logger,
    toError,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { requestChallenge, attestDevice } from '../api/integrity'
import { useAppIntegrityStore } from '../store'
import type { AppIntegrityStatus, AttestPayload } from '../models'
import {
    PlayIntegrityInternalError,
    PlayIntegrityServiceDiedError,
    PlayStoreUnavailableError,
} from '../errors'
import { getValidIntegrityToken } from './getValidIntegrityToken'
import { reportMissingIntegrityToken } from './reportMissingIntegrityToken'
import { restoreIntegrityToken } from './restoreIntegrityToken'
import { saveIntegrityToken } from './savedIntegrityToken'

export type RegisterAppIntegrityParams = {
    deployment: WalletMode
    signal?: AbortSignal
}

export type RegisterAppIntegrityResult = {
    status: AppIntegrityStatus
    error?: string
}

/** The longest a guarded request holds for the launch's attestation. */
export const INTEGRITY_REGISTRATION_WAIT_MS = 10_000

// Shared with its run, so one given up on knows its failure is already counted.
type Attempt = { isGivenUpOn: boolean }

let inFlight: Nullable<{
    promise: Promise<unknown>
    startedAt: number
    attempt: Attempt
}> = null
// Set while the launch reads its saved token; a guarded request waits for it.
let restoring: Nullable<Promise<void>> = null

/**
 * The soonest a settled registration is run again for a request that still has
 * no token. Doubles with each failure in a row, up to
 * {@link INTEGRITY_REATTEMPT_MAX_COOLDOWN_MS}: every attempt spends the
 * platform's attestation quota, and a device that can never attest would
 * otherwise spend it for as long as the app is open.
 */
export const INTEGRITY_REATTEMPT_COOLDOWN_MS = 30_000

export const INTEGRITY_REATTEMPT_MAX_COOLDOWN_MS = 15 * 60 * 1000

/** A registration still unsettled after this is given up on, so a native attest that never returns can't block every later attempt. */
export const INTEGRITY_REGISTRATION_HANG_MS = 60_000

// What the launch registered with; null until it has, so nothing attests before boot does.
let lastDeployment: Nullable<WalletMode> = null
let lastSettledAt = 0
let lastStatus: Nullable<AppIntegrityStatus> = null
// Failures in a row that spent an attestation; an offline attempt spends none.
let failureStreak = 0
// A transient Play failure opening a streak is logged as expected; the next failure of that streak is the "keeps failing" report.
let streakOpenedOnTransientError = false

/** Wait before the one retry of a transient Play failure. */
export const PLAY_INTEGRITY_RETRY_DELAY_MS = 1000

// Play Integrity -2 and -9, as `@expo/app-integrity` codes them.
const PLAY_STORE_UNAVAILABLE_CODES: readonly string[] = [
    'ERR_APP_INTEGRITY_PLAY_STORE_NOT_FOUND',
    'ERR_APP_INTEGRITY_CANNOT_BIND_SERVICE',
]

const PLAY_INTEGRITY_NETWORK_ERROR_CODE = 'ERR_APP_INTEGRITY_NETWORK_ERROR'
const PLAY_INTEGRITY_INTERNAL_ERROR_CODE = 'ERR_APP_INTEGRITY_INTERNAL_ERROR'
const PLAY_INTEGRITY_UNKNOWN_CODE = 'ERR_APP_INTEGRITY_UNKNOWN'
const PLAY_SERVICE_DIED_MESSAGE = 'Binder has died'

const readNativeIntegrityCode = (error: unknown): Optional<string> => {
    if (!(error instanceof Error)) return undefined
    try {
        const { code } = error as Error & { code?: unknown }
        return typeof code === 'string' ? code : undefined
    } catch {
        // A throwing accessor must not turn a failed registration into a rejected one.
        return undefined
    }
}

export const readPlayStoreUnavailableCode = (
    error: unknown,
): Optional<string> => {
    const code = readNativeIntegrityCode(error)
    return code !== undefined && PLAY_STORE_UNAVAILABLE_CODES.includes(code)
        ? code
        : undefined
}

/** Play Integrity -3: the network dropped while Play minted the token. */
export const isPlayIntegrityNetworkError = (error: unknown): boolean =>
    readNativeIntegrityCode(error) === PLAY_INTEGRITY_NETWORK_ERROR_CODE

/** Play Integrity -100: Google's own unknown internal error. */
export const isPlayIntegrityInternalError = (error: unknown): boolean =>
    readNativeIntegrityCode(error) === PLAY_INTEGRITY_INTERNAL_ERROR_CODE

/**
 * The Play Store process died while the call was pending. Play rejects with a
 * plain RemoteException, which gets the catch-all code that iOS uses too, so
 * only the message tells it apart.
 */
export const isPlayIntegrityServiceDiedError = (error: unknown): boolean => {
    if (readNativeIntegrityCode(error) !== PLAY_INTEGRITY_UNKNOWN_CODE) {
        return false
    }
    const { message } = error as { message?: unknown }
    return (
        typeof message === 'string' &&
        message.includes(PLAY_SERVICE_DIED_MESSAGE)
    )
}

const toTransientPlayIntegrityError = (error: unknown): Optional<AppError> => {
    if (isPlayIntegrityInternalError(error))
        return new PlayIntegrityInternalError(toError(error))
    if (isPlayIntegrityServiceDiedError(error))
        return new PlayIntegrityServiceDiedError(toError(error))
    return undefined
}

// The challenge is only hashed into the request on Android and isn't consumed until attestDevice, so it can be attested again as is.
const withTransientErrorRetry = async <T>(
    attempt: () => Promise<T>,
): Promise<T> => {
    try {
        return await attempt()
    } catch (error) {
        const transientError = toTransientPlayIntegrityError(error)
        if (!transientError) throw error
        logger.error(transientError, {
            step: 'registerAppIntegrity',
            isRetrying: true,
        })
        return deferToNextCycle(attempt, PLAY_INTEGRITY_RETRY_DELAY_MS)
    }
}

const toFailureReport = (
    error: unknown,
    message: string,
    isTransientExpected: boolean,
): Error | string => {
    const code = readPlayStoreUnavailableCode(error)
    if (code !== undefined)
        return new PlayStoreUnavailableError(code, toError(error))
    const transientError = isTransientExpected
        ? toTransientPlayIntegrityError(error)
        : undefined
    if (transientError) return transientError
    return error instanceof Error ? error : message
}

const reattemptCooldownMs = (): number =>
    Math.min(
        INTEGRITY_REATTEMPT_COOLDOWN_MS * 2 ** Math.max(0, failureStreak - 1),
        INTEGRITY_REATTEMPT_MAX_COOLDOWN_MS,
    )

/**
 * Resolves when the registration in flight settles, at once when none is, or
 * `timeoutMs` after it started: the deadline is the registration's, so a hung
 * attestation costs each later call nothing. Never rejects. Before the launch
 * hook has started one, nothing is in flight and this returns at once; guarded
 * queries only mount after that hook's first effect.
 */
export const waitForIntegrityRegistration = (
    timeoutMs: number = INTEGRITY_REGISTRATION_WAIT_MS,
): Promise<void> => {
    if (!inFlight) return Promise.resolve()
    const { promise: pending, startedAt } = inFlight
    const remaining = startedAt + timeoutMs - Date.now()
    if (remaining <= 0) return Promise.resolve()
    return new Promise<void>(resolve => {
        const timer = setTimeout(resolve, remaining)
        const done = () => {
            clearTimeout(timer)
            resolve()
        }
        pending.then(done, done)
    })
}

const runRegistration = async (
    { deployment, signal }: RegisterAppIntegrityParams,
    attempt: Attempt,
): Promise<RegisterAppIntegrityResult> => {
    const store = useAppIntegrityStore.getState()
    const { deviceInfo, appIntegrity } = getProvider()

    // App Attest only runs on distributed builds (staging + production), which
    // always operate in Apple's production attestation environment. Local
    // development builds emit sandbox attestations that the production-configured
    // backend rejects, so attestation is skipped there entirely.
    if (deviceInfo.getAppEnvironment() === 'development') {
        store.setStatus('skipped')
        return { status: 'skipped' }
    }

    store.setStatus('registering')
    store.setLastAttemptAt(new Date().toISOString())

    try {
        const platform = deviceInfo.getDevicePlatform()
        if (platform !== 'ios' && platform !== 'android') {
            store.setStatus('skipped')
            return { status: 'skipped' }
        }
        if (!(await appIntegrity.isSupported())) {
            store.setStatus('skipped')
            return { status: 'skipped' }
        }

        const deviceInstallationId = await deviceInfo.getDeviceInstallationID()
        const challenge = await requestChallenge({
            deviceInstallationId,
            platform,
            deployment,
            signal,
        })

        const { attestation, keyId } = await withTransientErrorRetry(() =>
            appIntegrity.attest(challenge),
        )

        let payload: AttestPayload
        if (platform === 'ios') {
            if (!keyId) {
                throw new Error('iOS attestation did not return a key id')
            }
            payload = {
                deviceInstallationId,
                platform: 'ios',
                keyId,
                attestation,
            }
        } else {
            payload = { deviceInstallationId, platform: 'android', attestation }
        }

        const { integrityToken, expiresAt } = await attestDevice({
            payload,
            deployment,
            signal,
        })

        store.setRegistration({
            integrityToken,
            expiresAt,
            keyId: payload.platform === 'ios' ? payload.keyId : null,
            deviceInstallationId,
        })
        void saveIntegrityToken(deployment, {
            integrityToken,
            expiresAt,
            deviceInstallationId,
        })
        failureStreak = 0
        streakOpenedOnTransientError = false
        return { status: 'success' }
    } catch (error) {
        const message = toError(error).message
        const isOffline =
            isConnectivityError(error) || isPlayIntegrityNetworkError(error)
        if (isOffline) {
            // The launch's handshake races the network coming up; the next
            // guarded request runs it again, so an offline device needs no
            // attention. The status still goes to the store for the UI.
            logger.warn('App integrity registration skipped: device offline', {
                step: 'registerAppIntegrity',
            })
        } else if (attempt.isGivenUpOn) {
            logger.warn(
                'App integrity registration failed after being given up',
                {
                    step: 'registerAppIntegrity',
                    error: message,
                },
            )
        } else if (failureStreak === 0) {
            // Report the error itself rather than a fixed string. A constant
            // message collapses every distinct cause — native attestation
            // failure, backend rejection, response-schema drift — into one
            // untriageable crash-reporter issue with no stack.
            logger.error(toFailureReport(error, message, true), {
                step: 'registerAppIntegrity',
            })
            streakOpenedOnTransientError =
                toTransientPlayIntegrityError(error) !== undefined
            failureStreak = 1
        } else if (streakOpenedOnTransientError) {
            // Still failing on a later registration, so it's no longer a blip.
            logger.error(toFailureReport(error, message, false), {
                step: 'registerAppIntegrity',
                failureStreak,
            })
            streakOpenedOnTransientError = false
            failureStreak += 1
        } else {
            // A device that cannot attest fails every reattempt the same way;
            // only the first of a streak goes to the crash reporter.
            logger.warn('App integrity registration failed again', {
                step: 'registerAppIntegrity',
                error: message,
                failureStreak,
            })
            failureStreak += 1
        }
        if (!isOffline && !attempt.isGivenUpOn) {
            reportMissingIntegrityToken({
                error,
                nativeCode: readNativeIntegrityCode(error),
                failureStreak,
            })
        }
        store.setError(message)
        return { status: 'error', error: message }
    }
}

export const registerAppIntegrity = (
    params: RegisterAppIntegrityParams,
): Promise<RegisterAppIntegrityResult> => {
    const attempt = { isGivenUpOn: false }
    const registration = runRegistration(params, attempt)
    const entry = { promise: registration, startedAt: Date.now(), attempt }
    inFlight = entry
    lastDeployment = params.deployment
    const settle = (status: AppIntegrityStatus) => {
        // An entry given up on as hung must not report over its successor.
        if (inFlight !== entry) return
        inFlight = null
        lastSettledAt = Date.now()
        lastStatus = status
    }
    registration.then(
        result => settle(result.status),
        () => settle('error'),
    )
    return registration
}

/**
 * The launch's start: restores the saved token, then attests unless that token
 * is far from expiry. Resolves once the restore is done and the registration, if
 * any, is in flight.
 */
export const startAppIntegrity = ({
    deployment,
}: {
    deployment: WalletMode
}): Promise<void> => {
    lastDeployment = deployment
    const start = restoreIntegrityToken(deployment).then(result => {
        restoring = null
        // Started before this resolves, so a waiting request joins it.
        if (result !== 'fresh') void registerAppIntegrity({ deployment })
    })
    restoring = start
    return start
}

const giveUpOnHungRegistration = (): void => {
    if (
        !inFlight ||
        Date.now() - inFlight.startedAt < INTEGRITY_REGISTRATION_HANG_MS
    ) {
        return
    }
    inFlight.attempt.isGivenUpOn = true
    inFlight = null
    lastSettledAt = Date.now()
    lastStatus = 'error'
    failureStreak += 1
    const error = new Error('App integrity registration hung')
    reportMissingIntegrityToken({
        error,
        nativeCode: undefined,
        failureStreak,
    })
    useAppIntegrityStore.getState().setError(error.message)
}

/**
 * For a guarded request that holds no valid token. The token expires, and the
 * launch's attestation can fail, so without this the request and every retry of
 * it would go out refused until the app restarts. Waits for the launch's restore,
 * then joins the registration in flight, or runs it again once the last one has cooled down,
 * and waits as {@link waitForIntegrityRegistration} does. A registration the
 * device skipped is not run again: its answer can't change while the app runs.
 * Never rejects.
 */
export const ensureIntegrityRegistration = (): Promise<void> => {
    if (restoring) {
        return restoring.then(() =>
            getValidIntegrityToken() === null
                ? ensureIntegrityRegistration()
                : undefined,
        )
    }
    giveUpOnHungRegistration()
    if (
        !inFlight &&
        lastDeployment !== null &&
        lastStatus !== 'skipped' &&
        Date.now() - lastSettledAt >= reattemptCooldownMs()
    ) {
        void registerAppIntegrity({ deployment: lastDeployment })
    }
    return waitForIntegrityRegistration()
}
