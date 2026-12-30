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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
    FIXTURE_CHAIN_ID,
    fixtureCodec,
    TEST_SIGNING_SCHEMES,
} from '@perawallet/wallet-core-chain-contract/testing'
import { fixtureBackupAdapter } from '@perawallet/wallet-core-chain-fixture/backup'
import { kmsCore } from '@perawallet/wallet-core-kms'
import {
    backupChainAdapters,
    backupItemKindId,
    backupSeedReference,
} from '../chain-adapter'
import { BackupAccountType, chainBackupKind } from '../cloud/models/payloads'
import {
    decryptBackupPayload,
    parseBackupEnvelope,
} from '../secure-backup/wrappers'

const toBase64Json = (value: unknown): string => btoa(JSON.stringify(value))

describe('backup dispatch for a chain of another family', () => {
    beforeEach(() => {
        backupChainAdapters.reset()
        backupChainAdapters.register(fixtureBackupAdapter)
    })

    it("names a seed by the chain's first derived address", async () => {
        const publicKey = new Uint8Array(32).fill(7)
        vi.spyOn(kmsCore, 'deriveFromSeed').mockResolvedValue({
            keyPairId: 'key',
            publicKey,
        })

        await expect(
            backupSeedReference('seed-1', FIXTURE_CHAIN_ID),
        ).resolves.toBe(
            fixtureCodec.fromPublicKey(publicKey, {
                scheme: TEST_SIGNING_SCHEMES.ed25519,
                networkId: 'mainnet',
            }),
        )
    })

    it("decodes an item's wire type into the chain's account kind", () => {
        expect(
            backupItemKindId(chainBackupKind('fixtureKey'), FIXTURE_CHAIN_ID),
        ).toBe('fx-local')
        expect(
            backupItemKindId(BackupAccountType.watch, FIXTURE_CHAIN_ID),
        ).toBe('fx-watch')
        expect(
            backupItemKindId(BackupAccountType.hdSeed, FIXTURE_CHAIN_ID),
        ).toBeUndefined()
    })

    it("opens a secure backup with the chain's own format", () => {
        const address = `fx${'a'.repeat(40)}`
        const envelope = parseBackupEnvelope(
            toBase64Json({
                ciphertext: toBase64Json([{ address, name: 'Savings' }]),
            }),
            FIXTURE_CHAIN_ID,
        )

        const payload = decryptBackupPayload(
            envelope,
            new Uint16Array(12),
            FIXTURE_CHAIN_ID,
        )

        expect(payload.accounts).toMatchObject([{ address, name: 'Savings' }])
    })
})
