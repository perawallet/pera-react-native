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

import { deviceChainAdapters } from '@perawallet/wallet-core-device'
import { kmsCore } from '@perawallet/wallet-core-kms'
import { getKeystore } from '@perawallet/wallet-extension-provider'
import { SIGNING_KEY_DOMAIN } from '../constants'
import { CannotSignError } from '../pipeline/errors'
import type { ProvableKey } from './listProvableKeys'
import { normalProofMessage, type ProofFields } from './message'

/**
 * Signs without a prompt, so callers wait for the unlock first: only the
 * extension's key store refuses to sign while the wallet is locked. Rejects with
 * the key store's own error.
 */
export const signNormalProof = async (
    key: ProvableKey,
    fields: ProofFields,
): Promise<string> => {
    const { proof } = deviceChainAdapters.get(key.chainId)
    if (!proof) {
        throw new CannotSignError(key.address, 'its chain has no device proof')
    }
    const message = normalProofMessage({
        ...fields,
        chain: proof.chain,
        address: proof.addressOf(key.address),
    })
    // Before it is open the key list is empty, and every key would look missing.
    await getKeystore().ready
    const signature = await kmsCore.sign(
        key.keyPairId,
        proof.payloadOf(message),
        SIGNING_KEY_DOMAIN,
    )
    return proof.encodeSignature(signature)
}
