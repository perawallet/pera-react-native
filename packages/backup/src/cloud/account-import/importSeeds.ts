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

import { hexToBytes } from '@perawallet/wallet-core-kms'
import {
    generateOrderedUniqueId,
    logger,
    toError,
} from '@perawallet/wallet-core-shared'
import { hdPositionOf, isHdSeedSecretsPayload } from '../models'
import type { PulledAccount } from '../restore/pullBackupItems'
import type { ImportSummary } from '../sync/types'
import type { ImportContext } from './types'

type ImportFailure = ImportSummary['failed'][number]

/** XHD root key (`kL || kR || chainCode`) length expected by `persistHDMasterKey`. */
const XHD_ROOT_LENGTH = 96

/**
 * `seed` is hex of the exact 96-byte XHD root that `persistHDMasterKey` stores,
 * so no BIP39 `fromSeed` step is needed. RN-internal format — Android uses
 * base64 + entropy-driven import and is not yet interoperable.
 */
const persistSeedFromBackup = async (
    { adapter, kms, abortIfStopped }: ImportContext,
    secretsPayload: { seed: string; entropy: string },
): Promise<{ seedKeyId: string; firstDerivedAddress: string }> => {
    if (secretsPayload.seed.length % 2 !== 0) {
        throw new Error('hdSeed seed hex must have an even length')
    }
    const rootKey = hexToBytes(secretsPayload.seed)
    if (rootKey.length !== XHD_ROOT_LENGTH) {
        throw new Error(
            `Unexpected HD seed length ${rootKey.length}; expected ${XHD_ROOT_LENGTH}-byte XHD root`,
        )
    }
    const entropy = hexToBytes(secretsPayload.entropy)
    const seedKeyId = generateOrderedUniqueId()
    try {
        // `persistHDMasterKey` zeroes `rootKey`/`entropy` in a finally.
        await kms.persistHDMasterKey({ keyId: seedKeyId, rootKey, entropy })
        const firstDerivedAddress = await adapter.seedReference(
            kms.keyStore,
            seedKeyId,
        )
        // A wipe that began during the write emptied the keystore before the
        // seed landed in it.
        abortIfStopped()
        return { seedKeyId, firstDerivedAddress }
    } catch (error) {
        // Always this call's own seed: the id was made above.
        await kms
            .removeKeyAndChildren(seedKeyId)
            .catch(removalError =>
                logger.error(
                    'importCloudBackupAccounts: a seed that must not stay could not be removed',
                    { seedKeyId, reason: toError(removalError).message },
                ),
            )
        throw error
    }
}

/**
 * Restoring onto a wallet that already holds a seed must reuse it:
 * `persistHDMasterKey` mints a fresh id and entropy child every call, so an
 * unguarded re-restore orphans a second copy of the user's HD root.
 */
const resolveHeldSeeds = async ({
    adapter,
    kms,
}: ImportContext): Promise<Map<string, string>> => {
    const held = new Map<string, string>()
    for (const seedKeyId of kms.seedKeys.keys()) {
        // Only bip39 roots — single-key seeds have no entropy child and
        // nothing to derive an address path against.
        if (!kms.hasSeedWithEntropy(seedKeyId)) continue
        try {
            held.set(
                await adapter.seedReference(kms.keyStore, seedKeyId),
                seedKeyId,
            )
        } catch (error) {
            // A seed we can't derive against can't be matched, so it just
            // doesn't participate in the guard.
            logger.warn(
                'importCloudBackupAccounts: failed to derive held seed address',
                { seedKeyId, reason: toError(error).message },
            )
        }
    }
    return held
}

/**
 * Runs before the main loop so HD children can derive against their
 * parent. Failures are returned rather than thrown: a seed that can't be
 * persisted costs only its own accounts.
 */
export const importSeeds = async (
    context: ImportContext,
    accounts: PulledAccount[],
): Promise<{
    seedKeyIdByFirstDerivedAddress: Map<string, string>
    failures: ImportFailure[]
}> => {
    const seedKeyIdByFirstDerivedAddress = new Map<string, string>()
    const failures: ImportFailure[] = []

    // A held seed is resolved for any entry that derives from one, not only
    // when the batch carries the seed itself: a lone child arriving by sync, or
    // a restore onto a device that already holds the wallet, derives against it.
    const needsSeeds = accounts.some(
        ({ addressPayload, secretsPayload }) =>
            (!!secretsPayload && isHdSeedSecretsPayload(secretsPayload)) ||
            hdPositionOf(addressPayload) !== null,
    )
    if (!needsSeeds) {
        return { seedKeyIdByFirstDerivedAddress, failures }
    }

    const heldSeedKeyIdByFirstDerivedAddress = await resolveHeldSeeds(context)
    for (const [reference, seedKeyId] of heldSeedKeyIdByFirstDerivedAddress) {
        seedKeyIdByFirstDerivedAddress.set(reference, seedKeyId)
    }

    for (const { address, secretsPayload } of accounts) {
        if (!secretsPayload || !isHdSeedSecretsPayload(secretsPayload)) continue
        context.abortIfStopped()
        try {
            // The serializer always sets the seed payload's `address` to the
            // first-derived address.
            const heldSeedKeyId =
                heldSeedKeyIdByFirstDerivedAddress.get(address)
            if (heldSeedKeyId) {
                seedKeyIdByFirstDerivedAddress.set(address, heldSeedKeyId)
                continue
            }
            const { seedKeyId, firstDerivedAddress } =
                await persistSeedFromBackup(context, secretsPayload)
            seedKeyIdByFirstDerivedAddress.set(firstDerivedAddress, seedKeyId)
        } catch (error) {
            context.abortIfStopped()
            const reason = toError(error).message
            logger.warn('importCloudBackupAccounts: failed to import HD seed', {
                address,
                reason,
            })
            failures.push({ address, reason })
        }
    }

    return { seedKeyIdByFirstDerivedAddress, failures }
}
