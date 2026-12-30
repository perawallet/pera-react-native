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
    AddressMismatchError,
    buildAccount,
    type LocalKeySeed,
    type MintedAccount,
    type SingleKeyAccountOps,
} from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    fixtureCodec,
    TEST_SIGNING_SCHEMES,
} from '@perawallet/wallet-core-chain-contract/testing'
import { FIXTURE_CHAIN_ID } from '../chain'
import type { Complete } from '../complete'

// No key store: the fixture may not load kms, so its keys are made up from the
// words. A suite that counts kms mints hands in its own operations.
const publicKeyOf = (mnemonicIndices: Uint16Array): Uint8Array => {
    const publicKey = new Uint8Array(32)
    mnemonicIndices.forEach((word, index) => {
        publicKey[index % publicKey.length] ^= word & 0xff
    })
    return publicKey
}

let created = 0

const mint = (
    publicKey: Uint8Array,
    id: string,
    scope: ChainScope,
): MintedAccount => ({
    account: buildAccount({
        custody: { kind: 'local', seed: null },
        chainId: FIXTURE_CHAIN_ID,
        chains: {
            [FIXTURE_CHAIN_ID]: {
                address: fixtureCodec.fromPublicKey(publicKey, {
                    scheme: TEST_SIGNING_SCHEMES.ed25519,
                    networkId: scope.networkId,
                }),
                keyPairId: `${id}-sign`,
            },
        },
    }),
    seedKeyId: id,
    isNewSeed: true,
})

export const fixtureSingleKeyAccounts: Complete<SingleKeyAccountOps> = {
    create: async (request, scope) => {
        created += 1
        return mint(
            new Uint8Array(32).fill(created),
            request.id ?? `fx-seed-${created}`,
            scope,
        )
    },
    importMnemonic: async (
        { mnemonicIndices, expectedAddress, isHeld },
        scope,
        save,
    ) => {
        const publicKey = publicKeyOf(mnemonicIndices)
        const minted = mint(publicKey, `fx-seed-imported`, scope)
        const address = minted.account.chains[FIXTURE_CHAIN_ID]!.address
        if (expectedAddress !== undefined && address !== expectedAddress) {
            throw new AddressMismatchError(expectedAddress, address)
        }
        if (isHeld(address)) return []
        await save(minted)
        return minted.account
    },
    // The checksum: the word indices add up to a multiple of the list's size.
    isValidMnemonic: (_seed: LocalKeySeed, mnemonicIndices) =>
        mnemonicIndices.reduce((sum, word) => sum + word, 0) % 2048 === 0,
    findAlternateImportKinds: async () => [],
}
