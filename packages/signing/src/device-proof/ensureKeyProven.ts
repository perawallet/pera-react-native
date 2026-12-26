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
    chainAccountOf,
    getAllAccounts,
} from '@perawallet/wallet-core-accounts'
import type {
    ChainScope,
    WalletMode,
} from '@perawallet/wallet-core-chain-contract'
import { deploymentOf } from '@perawallet/wallet-core-config'
import {
    deviceChainAdapters,
    deviceIdForDeployment,
    ensureDeviceSecret,
    hardwareProofDateOf,
    isDeviceProofsActive,
    proofKeyIdOf,
    readDeviceSecretHash,
    useDeviceStore,
    type ProofKey,
} from '@perawallet/wallet-core-device'
import { logger, withTimeout } from '@perawallet/wallet-core-shared'
import { getKeystore } from '@perawallet/wallet-extension-provider'
import { DeviceProofError } from '../pipeline/errors'
import { listProvableKeys, type ProvableKey } from './listProvableKeys'
import { assertMayRun, proveKey, stopReasonOf } from './proveKeys'
import { isDeviceProofSyncRunning, syncDeviceProofs } from './syncDeviceProofs'

const LIMIT_MS = 15_000
const SYNC_POLL_MS = 200
const HARDWARE_PROOF_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000

const currentDeviceId = (deployment: WalletMode) =>
    deviceIdForDeployment(useDeviceStore.getState(), deployment)

/** Each names the deployment, the device, the secret's hash and the key. */
const provenThisSession = new Set<string>()
const running = new Map<string, Promise<void>>()

// Looks at the lock and never asks for it, so no background sync finds it taken.
const untilSyncEnds = async (
    deployment: WalletMode,
    mayRun: () => boolean,
): Promise<void> => {
    while (await isDeviceProofSyncRunning(deployment)) {
        assertMayRun(mayRun)
        await new Promise(resolve => setTimeout(resolve, SYNC_POLL_MS))
    }
}

const checkKey = async (
    deployment: WalletMode,
    deviceId: string,
    key: ProvableKey,
    mayRun: () => boolean,
): Promise<void> => {
    await getKeystore().ready
    await ensureDeviceSecret(deployment)
    const secretHash = await readDeviceSecretHash(deployment)
    const memoryId = [deployment, deviceId, secretHash, proofKeyIdOf(key)].join(
        '/',
    )
    if (provenThisSession.has(memoryId)) return
    assertMayRun(mayRun)

    let verdict = await proveKey(deployment, key, mayRun)
    if (verdict === 'denied') throw new DeviceProofError('refused')
    if (verdict === 'secretRefused') {
        // Another of this device's keys may still replace the secret.
        if (await isDeviceProofSyncRunning(deployment)) {
            await untilSyncEnds(deployment, mayRun)
        } else {
            await syncDeviceProofs(deployment, mayRun, true)
        }
        verdict = await proveKey(deployment, key, mayRun)
    }
    // Replaced meanwhile, the proof is not this device's.
    if (verdict !== 'proven' || currentDeviceId(deployment) !== deviceId) {
        throw new DeviceProofError('unavailable')
    }
    if (mayRun()) provenThisSession.add(memoryId)
}

const checkKeyInTime = async (
    deployment: WalletMode,
    deviceId: string,
    key: ProvableKey,
): Promise<void> => {
    let isOver = false
    try {
        await withTimeout(
            checkKey(deployment, deviceId, key, () => !isOver),
            LIMIT_MS,
            'ensureKeyProven',
            () => new DeviceProofError('unavailable'),
        )
    } catch (error) {
        if (error instanceof DeviceProofError) throw error
        logger.warn('Device key check stopped', {
            deployment,
            reason: stopReasonOf(error),
        })
        throw new DeviceProofError('unavailable')
    } finally {
        isOver = true
    }
}

const assertHardwareProven = (
    scope: ChainScope,
    deployment: WalletMode,
    key: ProofKey,
    addressOf: (address: string) => string,
): void => {
    const isHardware = getAllAccounts().some(account => {
        const entry = chainAccountOf(account, scope.chainId)
        return (
            account.custody.kind === 'hardware' &&
            entry !== null &&
            entry !== undefined &&
            addressOf(entry.address) === key.address
        )
    })
    // No key at all, as for a watched address: nothing here can ever prove it.
    if (!isHardware) throw new DeviceProofError('refused')
    const provenAt = hardwareProofDateOf(
        useDeviceStore.getState(),
        deployment,
        key,
    )
    if (
        provenAt === null ||
        Date.now() - provenAt >= HARDWARE_PROOF_MAX_AGE_MS
    ) {
        throw new DeviceProofError('hardwareUnverified')
    }
}

/**
 * Resolves once this device has proven the address's own key to the server, and
 * proves it on the spot when needed. Rejects with a `DeviceProofError`. Free
 * while proofs are not active. Waits for no lock of the background sync.
 */
export const ensureKeyProven = async (
    scope: ChainScope,
    address: string,
): Promise<void> => {
    const deployment = deploymentOf(scope)
    if (deployment === null || !isDeviceProofsActive(deployment)) return
    const deviceId = currentDeviceId(deployment)
    // Without one the request itself has its own outcome.
    if (deviceId === null) return
    const proof = deviceChainAdapters.has(scope.chainId)
        ? deviceChainAdapters.get(scope.chainId).proof
        : undefined
    if (!proof) return

    const wanted = { chain: proof.chain, address: proof.addressOf(address) }
    const keyId = proofKeyIdOf(wanted)
    const key = listProvableKeys(getAllAccounts()).find(
        each => proofKeyIdOf(each) === keyId,
    )
    if (!key) {
        assertHardwareProven(scope, deployment, wanted, proof.addressOf)
        return
    }

    const runId = [deployment, deviceId, keyId].join('/')
    let run = running.get(runId)
    if (!run) {
        run = checkKeyInTime(deployment, deviceId, key).finally(() =>
            running.delete(runId),
        )
        running.set(runId, run)
    }
    await run
}
