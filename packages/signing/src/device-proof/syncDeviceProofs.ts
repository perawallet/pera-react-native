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
    getAllAccounts,
    isAccountsStoreTrustedForDeletion,
} from '@perawallet/wallet-core-accounts'
import type { WalletMode } from '@perawallet/wallet-core-chain-contract'
import {
    areRegistrationsPaused,
    deviceIdForDeployment,
    ensureDeviceSecret,
    guardAgainstPause,
    isDeviceProofsActive,
    isDeviceSecretLeftBehind,
    isKeyStoreLockedError,
    noteUnreadableSecret,
    readDeviceSecretStatus,
    useDeviceStore,
    verifiedHardwareKeysOf,
} from '@perawallet/wallet-core-device'
import {
    isLockHeld,
    logger,
    withLockIfFree,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import {
    getKeystore,
    getKeystoreStore,
} from '@perawallet/wallet-extension-provider'
import { listProvableKeys, type ProvableKey } from './listProvableKeys'
import {
    assertMayRun,
    isSecretRefused,
    MAX_STUCK_RUNS,
    proveKeys,
    stopReasonOf,
    type ProofOutcome,
} from './proveKeys'
import { signNormalProof } from './signNormalProof'

export type SyncResult = {
    outcome: ProofOutcome | 'skipped'
    provenCount: number
    /** Only a new device without the old secret can help. */
    mustReplaceDevice: boolean
}

const resultOf = (outcome: SyncResult['outcome']): SyncResult => ({
    outcome,
    provenCount: 0,
    mustReplaceDevice: false,
})

const mustReplace: SyncResult = {
    ...resultOf('secretRefused'),
    mustReplaceDevice: true,
}

const currentId = (deployment: WalletMode) =>
    deviceIdForDeployment(useDeviceStore.getState(), deployment)

/** Runs in which a lost secret could not be replaced, for one device each. */
const unkeptSecrets = new Map<
    WalletMode,
    { deviceId: Nullable<string>; runs: number }
>()

const noteUnkeptSecret = (
    deployment: WalletMode,
    deviceId: Nullable<string>,
): number => {
    const known = unkeptSecrets.get(deployment)
    const runs = known?.deviceId === deviceId ? known.runs + 1 : 1
    unkeptSecrets.set(deployment, { deviceId, runs })
    return runs
}

// Signing opens a sealed key as reading the secret does, so one signature shows
// that the key store works. No server takes a proof of these fields.
const canUseAnyKey = async (
    keys: readonly ProvableKey[],
    assertMayGoOn: () => void,
): Promise<boolean> => {
    for (const key of keys) {
        assertMayGoOn()
        try {
            await signNormalProof(key, {
                network: 'none',
                chain: key.chain,
                address: key.address,
                deviceId: '0',
                secretHash: '0'.repeat(64),
                nonce: '0'.repeat(64),
            })
            return true
        } catch {
            // The next key may still work.
        }
    }
    return false
}

const runSync = async (
    deployment: WalletMode,
    mayRun: () => boolean,
    isUserWaiting: boolean,
): Promise<SyncResult> => {
    const assertNoPauseStarted = guardAgainstPause()
    const assertNotPaused = () => {
        assertNoPauseStarted()
        assertMayRun(mayRun)
    }
    const deviceId = currentId(deployment)
    const status = await readDeviceSecretStatus(deployment)
    if (status === 'unreadable') {
        noteUnreadableSecret(deployment)
        return resultOf('incomplete')
    }
    // Before it is open its key list is empty.
    await getKeystore().ready
    assertNotPaused()

    // One that failed to load holds no accounts, like a wallet without keys.
    if (!isAccountsStoreTrustedForDeletion()) return resultOf('incomplete')

    let keys = listProvableKeys(getAllAccounts())
    // Only then: in any other case a key that is not listed may be a fault that
    // passes, and a replaced device does not come back.
    if (isDeviceSecretLeftBehind(deployment)) {
        const listed = new Set(
            getKeystoreStore().state.keys.map(({ id }) => id),
        )
        keys = keys.filter(({ keyPairId }) => listed.has(keyPairId))
    }
    if (keys.length === 0) {
        if (status === 'lost' || isSecretRefused(deployment)) {
            return mustReplace
        }
        if (status === 'none') return resultOf('complete')
    } else {
        try {
            await ensureDeviceSecret(deployment)
        } catch (error) {
            if (isKeyStoreLockedError(error)) throw error
            const assertMayGoOn = () => {
                assertNotPaused()
                if (currentId(deployment) !== deviceId) throw error
            }
            // A secret also reads as lost after a few runs of a failing store.
            if (
                (await readDeviceSecretStatus(deployment)) !== 'lost' ||
                !(await canUseAnyKey(keys, assertMayGoOn))
            ) {
                throw error
            }
            assertMayGoOn()
            const runs = noteUnkeptSecret(deployment, deviceId)
            if (runs < MAX_STUCK_RUNS) throw error
            return mustReplace
        }
        assertNotPaused()
        unkeptSecrets.delete(deployment)
    }

    const { outcome, provenCount } = await proveKeys(
        deployment,
        keys,
        verifiedHardwareKeysOf(useDeviceStore.getState(), deployment),
        mayRun,
        isUserWaiting,
    )
    return {
        outcome,
        provenCount,
        mustReplaceDevice: outcome === 'secretRefused',
    }
}

const lockOf = (deployment: WalletMode) => `device-proof:${deployment}`

/** In any window of the wallet. */
export const isDeviceProofSyncRunning = (
    deployment: WalletMode,
): Promise<boolean> => isLockHeld(lockOf(deployment))

/**
 * Proves every key this device can prove without the user, and makes the
 * device secret when it needs one. Never rejects. The caller waits for the
 * unlock first: a phone's key store signs while the PIN screen is up. Not in
 * the registration queue, which a wallet with many keys would hold up. Once
 * `mayRun` is false, as after a lock, it signs and sends nothing more.
 */
export const syncDeviceProofs = async (
    deployment: WalletMode,
    mayRun: () => boolean = () => true,
    isUserWaiting = false,
): Promise<SyncResult> => {
    try {
        if (
            areRegistrationsPaused() ||
            currentId(deployment) === null ||
            !isDeviceProofsActive(deployment)
        ) {
            return resultOf('skipped')
        }
        const result = await withLockIfFree(lockOf(deployment), () =>
            runSync(deployment, mayRun, isUserWaiting),
        )
        return result ?? resultOf('incomplete')
    } catch (error) {
        logger.warn('Device key proofs did not start', {
            deployment,
            reason: stopReasonOf(error),
        })
        return resultOf('incomplete')
    }
}
