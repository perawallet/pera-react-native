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
    WALLET_MODES,
    type WalletMode,
} from '@perawallet/wallet-core-chain-contract'
import {
    commitSecret,
    hasSecret,
    removeSecret,
    withSecret,
    zeroBytes,
} from '@perawallet/wallet-core-kms'
import {
    AppError,
    bytesToHex,
    ErrorCategory,
    isPeraNetworkError,
    logger,
    withLock,
    withTimeout,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import {
    DEVICE_SECRET_PREFIX,
    getKeystore,
    isMasterKeyReadError,
    isReplacementKeystore,
    keystoreSubtle,
    nameInKeystore,
    refreshKeysFromOtherWindows,
} from '@perawallet/wallet-extension-provider'
import { guardAgainstPause } from '../registrations/registrationQueue'
import { useDeviceStore } from '../store'

const SECRET_LENGTH = 32
const MAX_UNREADABLE_RUNS = 3
const READ_LIMIT_MS = 3000
const HOLD_LIMIT_MS = 1000
const LEFTOVER_LIMIT_MS = 1000

export type DeviceSecretStatus = 'none' | 'lost' | 'unreadable' | 'ok'

type ReadFault = 'locked' | 'keyStoreUnavailable' | 'readFailed'

type SecretRead<T> =
    | { status: 'ok'; value: T }
    | { status: 'none' | 'lost' }
    | { status: 'unreadable'; reason: ReadFault }

/** The secret exists but cannot be read now. Carries the reason, never a value. */
export class DeviceSecretUnreadableError extends AppError {
    constructor(reason: ReadFault) {
        super(`Device secret could not be read: ${reason}`, {
            category: ErrorCategory.KMS,
            retryable: true,
            // Polls read every few seconds, and a locked wallet is no crash.
            expected: true,
        })
    }
}

/** A registration was not sent: without its secret, a known device looks unknown. */
export class DeviceSecretUnavailableError extends AppError {
    constructor(status: 'lost' | 'unreadable') {
        super(`Device registration not sent: the secret is ${status}`, {
            category: ErrorCategory.KMS,
            retryable: true,
            expected: true,
        })
    }
}

/** The server holds another secret for this device than the one it was sent. */
export const isDeviceSecretMismatchError = (error: unknown): boolean =>
    isPeraNetworkError(error) &&
    error.status === 422 &&
    error.backendCode === 'device_secret_mismatch'

export class DeviceSecretNotRemovedError extends AppError {
    constructor() {
        super('Device secret is still in the key store after its removal', {
            category: ErrorCategory.KMS,
            retryable: true,
        })
    }
}

const lastFaults = new Map<WalletMode, ReadFault>()
const loggedFaults = new Map<WalletMode, ReadFault>()
const unreadableRuns = new Map<WalletMode, number>()

const secretId = (deployment: WalletMode) =>
    `${DEVICE_SECRET_PREFIX}${deployment}`
const lockName = (deployment: WalletMode) => `device-secret:${deployment}`

// By name: the classes live in packages this one does not depend on.
const isNamed = (error: unknown, name: string): boolean =>
    [error, (error as Nullable<{ cause?: unknown }>)?.cause].some(
        each => each instanceof Error && each.name === name,
    )

const faultOf = (error: unknown): ReadFault =>
    isNamed(error, 'VaultLockedError') || isMasterKeyReadError(error)
        ? 'locked'
        : 'readFailed'

/** The key store refuses every key until the wallet is unlocked. */
export const isKeyStoreLockedError = (error: unknown): boolean =>
    faultOf(error) === 'locked'

const isMarked = (deployment: WalletMode): boolean =>
    useDeviceStore.getState().secretDeployments.includes(deployment)

const currentKeystore = () => nameInKeystore('keystore')

/**
 * The secret was made in an earlier key store than the one in use, which holds
 * neither it nor the keys of its time.
 */
export const isDeviceSecretLeftBehind = (deployment: WalletMode): boolean => {
    const madeIn = useDeviceStore.getState().secretKeystores[deployment]
    return (
        isReplacementKeystore() &&
        madeIn !== undefined &&
        madeIn !== currentKeystore()
    )
}

/** False says only that this window knows of no secret; another one may. */
export const isDeviceSecretKnown = (deployment: WalletMode): boolean =>
    isMarked(deployment) || hasSecret(secretId(deployment))

// The app can stop after the commit and before the marker is set. The listing is
// checked again because this window may have forgotten the secret during the read.
const repairMarker = (deployment: WalletMode): void => {
    if (isMarked(deployment)) return
    if (hasSecret(secretId(deployment))) {
        useDeviceStore
            .getState()
            .markDeviceSecretMade(deployment, currentKeystore())
    }
}

const readSecretWhenOpen = async <T>(
    deployment: WalletMode,
    use: (bytes: Uint8Array) => T | Promise<T>,
    readKeysAgain: 'always' | 'ifMarked' = 'always',
): Promise<SecretRead<T>> => {
    const id = secretId(deployment)
    const notListed = (): SecretRead<T> => {
        lastFaults.delete(deployment)
        return { status: isMarked(deployment) ? 'lost' : 'none' }
    }
    const fail = (reason: ReadFault): SecretRead<T> => {
        lastFaults.set(deployment, reason)
        return { status: 'unreadable', reason }
    }

    try {
        await getKeystore().ready
        if (
            !hasSecret(id) &&
            (readKeysAgain === 'always' || isMarked(deployment))
        ) {
            await refreshKeysFromOtherWindows()
        }
    } catch {
        return fail('keyStoreUnavailable')
    }
    if (!hasSecret(id)) return notListed()

    let reason: ReadFault = 'readFailed'
    try {
        const value = await withSecret(id, use)
        if (value !== null) {
            lastFaults.delete(deployment)
            unreadableRuns.delete(deployment)
            repairMarker(deployment)
            return { status: 'ok', value }
        }
    } catch (error) {
        reason = faultOf(error)
        if (isNamed(error, 'KeyNotFoundError')) {
            // Another window may have forgotten it while it is still listed here.
            try {
                await refreshKeysFromOtherWindows()
            } catch {
                return fail('keyStoreUnavailable')
            }
            if (!hasSecret(id)) return notListed()
        }
    }
    const read = fail(reason)
    const runs = unreadableRuns.get(deployment) ?? 0
    return reason === 'readFailed' && runs >= MAX_UNREADABLE_RUNS
        ? { status: 'lost' }
        : read
}

/** A key store that hangs reads as unreadable: registrations wait for this. */
const readSecret = <T>(
    ...args: Parameters<typeof readSecretWhenOpen<T>>
): Promise<SecretRead<T>> =>
    withTimeout(
        readSecretWhenOpen(...args),
        READ_LIMIT_MS,
        'Reading the device secret',
    ).catch((): SecretRead<T> => {
        lastFaults.set(args[0], 'keyStoreUnavailable')
        return { status: 'unreadable', reason: 'keyStoreUnavailable' }
    })

export const readDeviceSecretStatus = async (
    deployment: WalletMode,
): Promise<DeviceSecretStatus> =>
    (await readSecret(deployment, () => true)).status

/**
 * Counts one sync run that found the secret unreadable; after a few in a row it
 * reads as lost, so registration is not blocked for ever. Only
 * `syncDeviceProofs` calls it: polls would turn a short fault into a loss.
 */
export const noteUnreadableSecret = (deployment: WalletMode): void => {
    if (lastFaults.get(deployment) !== 'readFailed') return
    unreadableRuns.set(deployment, (unreadableRuns.get(deployment) ?? 0) + 1)
}

/** Makes a secret when there is none or it was lost. Not from inside its own lock. */
export const ensureDeviceSecret = async (
    deployment: WalletMode,
): Promise<void> => {
    const assertNotPaused = guardAgainstPause()
    return withLock(lockName(deployment), async () => {
        const status = await readDeviceSecretStatus(deployment)
        if (status !== 'none' && status !== 'lost') return
        // Nothing awaits between this check and the commit.
        assertNotPaused()

        const bytes = new Uint8Array(SECRET_LENGTH)
        try {
            crypto.getRandomValues(bytes)
            await commitSecret({ id: secretId(deployment), bytes })
        } finally {
            zeroBytes(bytes)
        }
        try {
            assertNotPaused()
        } catch (error) {
            // A wipe that started meanwhile may have cleared the keys already.
            await removeSecret(secretId(deployment))
            throw error
        }
        lastFaults.delete(deployment)
        unreadableRuns.delete(deployment)
        useDeviceStore
            .getState()
            .markDeviceSecretMade(deployment, currentKeystore())
    })
}

const valueOrThrow = <T>(read: SecretRead<T>): Nullable<T> => {
    if (read.status === 'unreadable') {
        throw new DeviceSecretUnreadableError(read.reason)
    }
    return read.status === 'ok' ? read.value : null
}

// The request client drops this error for optional headers, so it is logged here.
const logNewFault = (deployment: WalletMode): void => {
    const reason = lastFaults.get(deployment)
    if (reason === loggedFaults.get(deployment)) return
    if (!reason) {
        loggedFaults.delete(deployment)
        return
    }
    loggedFaults.set(deployment, reason)
    logger.warn('Device secret could not be read', { deployment, reason })
}

/** The `X-Device-Secret` text, or null without a known secret. Rejects when unreadable. */
export const readDeviceSecretHeader = async (
    deployment: WalletMode,
): Promise<Nullable<string>> => {
    const read = await readSecret(
        deployment,
        // A string because the request client only takes text for a header.
        bytes => bytesToHex(bytes),
        'ifMarked',
    )
    logNewFault(deployment)
    if (read.status === 'unreadable' && !isDeviceSecretKnown(deployment)) {
        return null
    }
    return valueOrThrow(read)
}

/** Lowercase hex sha256 of the bytes, or null without a secret. Rejects when unreadable. */
export const readDeviceSecretHash = async (
    deployment: WalletMode,
): Promise<Nullable<string>> =>
    valueOrThrow(
        await readSecret(
            deployment,
            async bytes =>
                bytesToHex(
                    new Uint8Array(
                        await keystoreSubtle.digest(
                            'SHA-256',
                            bytes as Uint8Array<ArrayBuffer>,
                        ),
                    ),
                ),
            'ifMarked',
        ),
    )

const dropSecret = async (deployment: WalletMode): Promise<void> => {
    const id = secretId(deployment)
    await removeSecret(id)
    // removeSecret swallows a failed delete.
    if (hasSecret(id)) throw new DeviceSecretNotRemovedError()
    lastFaults.delete(deployment)
    unreadableRuns.delete(deployment)
    useDeviceStore.getState().markDeviceSecretForgotten(deployment)
}

/**
 * Removes the secret and its marker, unless `assertMayForget` throws right
 * before. Not from inside its own lock.
 */
export const forgetDeviceSecret = (
    deployment: WalletMode,
    assertMayForget?: () => void,
): Promise<void> =>
    withLock(lockName(deployment), async () => {
        await getKeystore().ready
        await refreshKeysFromOtherWindows()
        assertMayForget?.()
        await dropSecret(deployment)
    })

/**
 * For a wipe: until the returned function is called, no window makes or forgets
 * a secret. Waits a second at most for one that is being made, then goes on.
 */
export const holdDeviceSecrets = async (): Promise<() => void> => {
    let release: () => void = () => undefined
    const released = new Promise<void>(resolve => {
        release = resolve
    })
    const holds = WALLET_MODES.map(
        deployment =>
            new Promise<void>((resolve, reject) => {
                withLock(lockName(deployment), () => {
                    resolve()
                    return released
                }).catch(reject)
            }),
    )
    try {
        await withTimeout(
            Promise.all(holds),
            HOLD_LIMIT_MS,
            'Holding the device secrets',
        )
    } catch (error) {
        logger.warn('The wipe goes on without holding the device secrets', {
            error,
        })
    }
    return release
}

/**
 * For the end of a wipe, once no window can seal a secret any more: removes
 * what a stuck holder made after {@link holdDeviceSecrets} gave up on it. Takes
 * no lock, since that holder may still have it, and does not wait for a key
 * store that cannot open. Rejects when a secret may be left, or after a second.
 */
export const removeLeftoverDeviceSecrets = (): Promise<void> => {
    const removeAll = async () => {
        await refreshKeysFromOtherWindows()
        await useDeviceStore.persist.rehydrate()
        await Promise.all(
            WALLET_MODES.filter(isDeviceSecretKnown).map(dropSecret),
        )
    }
    return withTimeout(
        removeAll(),
        LEFTOVER_LIMIT_MS,
        'Removing leftover device secrets',
    )
}
