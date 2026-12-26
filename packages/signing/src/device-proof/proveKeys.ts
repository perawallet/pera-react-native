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
import {
    deviceChainAdapters,
    deviceIdForDeployment,
    guardAgainstPause,
    isDeviceSecretMismatchError,
    isKeyStoreLockedError,
    proofKeyIdOf,
    readDeviceSecretHash,
    readDeviceSecretStatus,
    RegistrationsPausedError,
    requestKeyProofChallenge,
    submitKeyProofs,
    useDeviceStore,
    type KeyProof,
    type KeyProofResult,
    type ProofKey,
} from '@perawallet/wallet-core-device'
import {
    AppError,
    isPeraNetworkError,
    logger,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { InvalidSignableDataError } from '../pipeline/errors'
import type { ProvableKey } from './listProvableKeys'
import { proofNetworkOf } from './message'
import { signNormalProof } from './signNormalProof'

const MAX_CHALLENGE_KEYS = 500
const MAX_PROOFS = 20
/** Failed runs in one session before only a new device can help. */
export const MAX_STUCK_RUNS = 3

/**
 * `secretRefused`: the server holds another secret, and no key could replace
 * it. `incomplete`: worth another run later.
 */
export type ProofOutcome = 'complete' | 'secretRefused' | 'incomplete'

class DeviceReplacedError extends AppError {
    constructor() {
        super('The device was replaced during its key proofs', {
            retryable: true,
            expected: true,
        })
    }
}

/** The app was locked, or the wallet left, while a run was on its way. */
class ProofsStoppedError extends AppError {
    constructor() {
        super('The key proofs were stopped', {
            retryable: true,
            expected: true,
        })
    }
}

/** Throws when the app no longer allows a signature or a request for proofs. */
export const assertMayRun = (mayRun: () => boolean): void => {
    if (!mayRun()) throw new ProofsStoppedError()
}

type Counts = {
    proven: number
    unsigned: number
    /** The server did not accept the signature. */
    rejected: number
    refused: number
    withoutRoom: number
    leftOut: number
}

/** What this session knows of a deployment's current device and secret. */
type Memory = {
    deviceId: string
    secretHash: string
    withoutRoom: Set<string>
    /** Keys sent for this secret while the server held another one. */
    refused: Set<string>
    stuckRuns: number
}

const memories = new Map<WalletMode, Memory>()

const memoryOf = (
    deployment: WalletMode,
    deviceId: string,
    secretHash: string,
): Memory => {
    const known = memories.get(deployment)
    if (known?.deviceId === deviceId && known.secretHash === secretHash) {
        return known
    }
    const memory: Memory = {
        deviceId,
        secretHash,
        withoutRoom: new Set(),
        refused: new Set(),
        stuckRuns: 0,
    }
    memories.set(deployment, memory)
    return memory
}

/** The server refused the last registration for its secret, and that still stands. */
export const isSecretRefused = (
    deployment: WalletMode,
    state = useDeviceStore.getState(),
): boolean =>
    state.refusedSecretDeployments.includes(deployment) &&
    state.secretRegistration[deployment] === 'awaitingProof'

/** For logs: a network error's message holds the device id. */
export const stopReasonOf = (error: unknown): string => {
    if (isPeraNetworkError(error)) return error.backendCode ?? error.kind
    if (error instanceof RegistrationsPausedError) return 'paused'
    if (error instanceof DeviceReplacedError) return 'deviceReplaced'
    if (error instanceof ProofsStoppedError) return 'stopped'
    if (error instanceof InvalidSignableDataError) return 'invalidField'
    return isKeyStoreLockedError(error) ? 'locked' : 'other'
}

// Untried keys first. Then those on the device's account list: the server lets
// no other key replace a secret.
const inOrderOfUse = (
    deployment: WalletMode,
    keys: readonly ProvableKey[],
    refused: ReadonlySet<string>,
): ProvableKey[] => {
    const accounts =
        useDeviceStore.getState().registeredAccounts[deployment] ?? []
    const registered = new Set(
        accounts.flatMap(({ chainId, address }) => {
            const proof = deviceChainAdapters.has(chainId)
                ? deviceChainAdapters.get(chainId).proof
                : undefined
            if (!proof) return []
            return proofKeyIdOf({
                chain: proof.chain,
                address: proof.addressOf(address),
            })
        }),
    )
    const rankOf = (key: ProvableKey) => {
        const id = proofKeyIdOf(key)
        return (refused.has(id) ? 2 : 0) + (registered.has(id) ? 0 : 1)
    }
    return [...keys].sort((a, b) => rankOf(a) - rankOf(b))
}

const signGroup = async (
    group: readonly ProvableKey[],
    fields: Omit<Parameters<typeof signNormalProof>[1], 'chain' | 'address'>,
    counts: Counts,
    assertMayGoOn: () => void,
): Promise<KeyProof[]> => {
    const proofs: KeyProof[] = []
    for (const key of group) {
        assertMayGoOn()
        const { chain, address } = key
        try {
            const signature = await signNormalProof(key, {
                ...fields,
                chain,
                address,
            })
            proofs.push({ chain, address, format: 'normal', signature })
        } catch (error) {
            // These two would fail for every key.
            if (
                error instanceof InvalidSignableDataError ||
                isKeyStoreLockedError(error)
            ) {
                throw error
            }
            counts.unsigned++
        }
    }
    // A failure above may come from a wipe or from the device's replacement.
    assertMayGoOn()
    return proofs
}

/** The server's definite no; any other result is unclear. */
const DENIALS: ReadonlySet<Optional<string>> = new Set<
    KeyProofResult['result']
>(['invalid_signature', 'key_held_in_app', 'too_many_keys'])

/** A run for one key; it learns whether the server said no. */
type SingleKeyRun = { isDenied: boolean }

const runProofs = async (
    deployment: WalletMode,
    keys: readonly ProvableKey[],
    verifiedHardwareKeys: readonly ProofKey[],
    counts: Counts,
    mayRun: () => boolean,
    isUserWaiting: boolean,
    single?: SingleKeyRun,
): Promise<ProofOutcome> => {
    const assertNotPaused = guardAgainstPause()
    const currentId = () =>
        deviceIdForDeployment(useDeviceStore.getState(), deployment)
    const deviceId = currentId()
    const secretHash = await readDeviceSecretHash(deployment)
    if (deviceId === null || secretHash === null) return 'incomplete'
    const network = proofNetworkOf(deployment)
    // Before anything of an answer is used or stored. A lock does not matter
    // here: what the server has accepted holds, and to forget it costs a run.
    const assertSameDevice = () => {
        assertNotPaused()
        if (currentId() !== deviceId) throw new DeviceReplacedError()
    }
    // Before each request and each signature.
    const assertMayGoOn = () => {
        assertSameDevice()
        assertMayRun(mayRun)
    }

    const memory = memoryOf(deployment, deviceId, secretHash)
    const candidates = inOrderOfUse(
        deployment,
        keys.filter(key => !memory.withoutRoom.has(proofKeyIdOf(key))),
        memory.refused,
    )
    if (single && candidates.length === 0) single.isDenied = true
    let todo = candidates.slice(0, MAX_CHALLENGE_KEYS)
    const hardwareKeys = verifiedHardwareKeys.slice(
        0,
        MAX_CHALLENGE_KEYS - todo.length,
    )
    counts.leftOut =
        candidates.length +
        verifiedHardwareKeys.length -
        todo.length -
        hardwareKeys.length

    let refused: ProvableKey[] = []
    let isHeld = false
    const noteSecretHeld = () => {
        useDeviceStore.getState().markDeviceSecretHeld(deployment, deviceId)
        memory.stuckRuns = 0
        memory.refused.clear()
        if (isHeld) return
        isHeld = true
        // Refused only because no key of their group could replace the secret.
        todo = [...todo, ...refused]
        refused = []
    }

    let asked: readonly ProofKey[] = [...todo, ...hardwareKeys]
    while (asked.length > 0) {
        assertMayGoOn()
        const { nonce, missing } = await requestKeyProofChallenge(
            deployment,
            deviceId,
            {
                secretHash,
                keys: asked.map(({ chain, address }) => ({ chain, address })),
            },
        )
        assertSameDevice()
        const missingIds = new Set(missing.map(proofKeyIdOf))
        const isMissing = (key: ProofKey) => missingIds.has(proofKeyIdOf(key))
        useDeviceStore
            .getState()
            .forgetHardwareProofs(
                deployment,
                deviceId,
                hardwareKeys.filter(isMissing).map(proofKeyIdOf),
            )
        todo = todo.filter(isMissing)
        // The server tells what is proven only to the secret it holds.
        if (!asked.every(isMissing)) noteSecretHeld()

        const group = todo.slice(0, MAX_PROOFS)
        todo = todo.slice(MAX_PROOFS)
        const proofs = await signGroup(
            group,
            { network, deviceId, secretHash, nonce },
            counts,
            assertMayGoOn,
        )
        if (proofs.length > 0) {
            try {
                const answers = await submitKeyProofs(deployment, deviceId, {
                    nonce,
                    proofs,
                })
                assertSameDevice()
                const results = new Map(
                    answers.map(each => [proofKeyIdOf(each), each.result]),
                )
                let isAccepted = false
                for (const id of proofs.map(proofKeyIdOf)) {
                    const result = results.get(id)
                    if (single && DENIALS.has(result)) single.isDenied = true
                    if (result === 'proven') {
                        counts.proven++
                        isAccepted = true
                    } else if (result === 'too_many_keys') {
                        // Only for the secret it holds does it count the keys.
                        isAccepted = true
                        counts.withoutRoom++
                        memory.withoutRoom.add(id)
                    } else {
                        counts.rejected++
                    }
                }
                if (isAccepted) noteSecretHeld()
            } catch (error) {
                if (!isDeviceSecretMismatchError(error)) throw error
                assertSameDevice()
                const sentIds = new Set(proofs.map(proofKeyIdOf))
                refused.push(
                    ...group.filter(key => sentIds.has(proofKeyIdOf(key))),
                )
                if (!isHeld) sentIds.forEach(id => memory.refused.add(id))
            }
        }
        asked = todo
    }

    counts.refused = refused.length
    const failures = counts.unsigned + counts.rejected
    if (isHeld || (refused.length === 0 && !isSecretRefused(deployment))) {
        return failures + refused.length > 0 ? 'incomplete' : 'complete'
    }
    const isEveryKeyTried = candidates
        .slice(MAX_CHALLENGE_KEYS)
        .every(key => memory.refused.has(proofKeyIdOf(key)))
    if (!isEveryKeyTried || counts.rejected > 0) return 'incomplete'
    if (counts.unsigned > 0) {
        // The secret is read the way the keys are, so a fault of the whole key
        // store shows here.
        const status = await readDeviceSecretStatus(deployment)
        assertMayGoOn()
        // A user's retries must not count towards a new device.
        if (status !== 'ok' || isUserWaiting) return 'incomplete'
        // Keys that never work must not hold up the registration for ever.
        memory.stuckRuns++
        if (memory.stuckRuns < MAX_STUCK_RUNS) return 'incomplete'
        return 'secretRefused'
    }
    return refused.length > 0 ? 'secretRefused' : 'complete'
}

const runAndLog = async (
    deployment: WalletMode,
    keys: readonly ProvableKey[],
    verifiedHardwareKeys: readonly ProofKey[],
    mayRun: () => boolean,
    isUserWaiting: boolean,
    single?: SingleKeyRun,
): Promise<{ outcome: ProofOutcome; provenCount: number }> => {
    const counts: Counts = {
        proven: 0,
        unsigned: 0,
        rejected: 0,
        refused: 0,
        withoutRoom: 0,
        leftOut: 0,
    }
    try {
        const outcome = await runProofs(
            deployment,
            keys,
            verifiedHardwareKeys,
            counts,
            mayRun,
            isUserWaiting,
            single,
        )
        logger.info('Device key proofs ended', {
            deployment,
            outcome,
            ...counts,
        })
        return { outcome, provenCount: counts.proven }
    } catch (error) {
        logger.warn('Device key proofs stopped', {
            deployment,
            reason: stopReasonOf(error),
            ...counts,
        })
        return { outcome: 'incomplete', provenCount: counts.proven }
    }
}

/**
 * Asks the server which keys this device has not proven yet, and proves the
 * ones in `keys`, at most 500. `verifiedHardwareKeys` are only asked about: a
 * missing one loses its proof date. Once `mayRun` is false it signs and sends
 * nothing more. Never rejects, and makes no secret. A run that a user waits for
 * does not count towards a new device.
 */
export const proveKeys = (
    deployment: WalletMode,
    keys: readonly ProvableKey[],
    verifiedHardwareKeys: readonly ProofKey[] = [],
    mayRun: () => boolean = () => true,
    isUserWaiting = false,
): Promise<{ outcome: ProofOutcome; provenCount: number }> =>
    runAndLog(deployment, keys, verifiedHardwareKeys, mayRun, isUserWaiting)

/**
 * `proveKeys` for one key. `denied`: the server gave a definite no for the key
 * itself, which another try does not change.
 */
export const proveKey = async (
    deployment: WalletMode,
    key: ProvableKey,
    mayRun: () => boolean,
): Promise<'proven' | 'denied' | 'secretRefused' | 'incomplete'> => {
    const single: SingleKeyRun = { isDenied: false }
    const { outcome } = await runAndLog(
        deployment,
        [key],
        [],
        mayRun,
        true,
        single,
    )
    if (single.isDenied) return 'denied'
    return outcome === 'complete' ? 'proven' : outcome
}
