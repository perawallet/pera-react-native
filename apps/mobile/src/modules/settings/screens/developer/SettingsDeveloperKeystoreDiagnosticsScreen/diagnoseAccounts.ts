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
import { hdIndexOf, type WalletAccount } from '@perawallet/wallet-core-accounts'
import type {
    KeystoreDiagnostics,
    KeystoreRecordDiagnostic,
} from '@perawallet/wallet-extension-provider'
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'

/** The first thing that stops the account's keys or phrase from being read. */
export type AccountKeyVerdict =
    | 'ok'
    | 'not-local'
    | 'no-key-on-account'
    | 'key-record-missing'
    | 'seed-record-missing'
    | 'seed-not-recognised'
    | 'seed-material-unreadable'
    | 'entropy-record-missing'
    | 'entropy-material-missing'
    | 'entropy-material-unreadable'

export type AccountKeyDiagnostic = {
    accountId: string
    custody: string
    hdIndex: Nullable<{ account: number; keyIndex: number }>
    chains: {
        chainId: string
        address: string
        keyPairId: Nullable<string>
        key: Nullable<KeystoreRecordDiagnostic>
    }[]
    seed: Nullable<KeystoreRecordDiagnostic>
    entropy: Nullable<KeystoreRecordDiagnostic>
    /** Old-layout records that hold this seed's entropy but the keystore can't see. */
    strandedEntropyKeys: string[]
    verdict: AccountKeyVerdict
}

const SEED_TYPES = new Set(['seed', 'hd-seed', 'hd-root-key'])

const custodyLabel = ({ custody }: WalletAccount): string =>
    custody.kind === 'local' ? `local/${custody.seed ?? 'key'}` : custody.kind

const verdictOf = (
    account: WalletAccount,
    keys: readonly Nullable<KeystoreRecordDiagnostic>[],
    hasKeyPairId: boolean,
    seed: Nullable<KeystoreRecordDiagnostic>,
    entropy: Nullable<KeystoreRecordDiagnostic>,
): AccountKeyVerdict => {
    const { custody } = account
    if (custody.kind !== 'local') return 'not-local'
    if (!hasKeyPairId) return 'no-key-on-account'
    if (keys.includes(null)) return 'key-record-missing'
    if (custody.seed !== 'bip39') return 'ok'
    if (!seed) return 'seed-record-missing'
    if (!SEED_TYPES.has(seed.type ?? '') || seed.scheme !== 'bip39') {
        return 'seed-not-recognised'
    }
    if (seed.doesMaterialOpen === false) return 'seed-material-unreadable'
    if (!entropy) return 'entropy-record-missing'
    if (!entropy.hasMaterial) return 'entropy-material-missing'
    if (entropy.doesMaterialOpen === false) return 'entropy-material-unreadable'
    return 'ok'
}

/** Walks each account from its keys to its seed and the seed's entropy record, as the KMS does. */
export const diagnoseAccounts = (
    accounts: readonly WalletAccount[],
    keystore: KeystoreDiagnostics,
): AccountKeyDiagnostic[] => {
    const byId = new Map(keystore.records.map(record => [record.id, record]))
    return accounts.map(account => {
        const chains = Object.entries(account.chains).flatMap(
            ([chainId, entry]) =>
                entry
                    ? [
                          {
                              chainId,
                              address: entry.address,
                              keyPairId: entry.keyPairId ?? null,
                              key:
                                  (entry.keyPairId === undefined
                                      ? undefined
                                      : byId.get(entry.keyPairId)) ?? null,
                          },
                      ]
                    : [],
        )
        const keyed = chains.filter(chain => chain.keyPairId !== null)
        const firstKey: Optional<KeystoreRecordDiagnostic> =
            keyed[0]?.key ?? undefined
        const seedId = firstKey?.parentKeyId ?? firstKey?.id
        const seed =
            (seedId === undefined ? undefined : byId.get(seedId)) ?? null
        const entropy =
            keystore.records.find(
                record =>
                    record.type === 'secret-key' &&
                    record.isEntropy &&
                    record.parentKeyId === seedId,
            ) ?? null
        return {
            accountId: account.id,
            custody: custodyLabel(account),
            hdIndex: hdIndexOf(account) ?? null,
            chains,
            seed,
            entropy,
            strandedEntropyKeys: keystore.flatRecords
                .filter(
                    record =>
                        record.isEntropy &&
                        seedId !== undefined &&
                        record.parentKeyId === seedId,
                )
                .map(record => record.storageKey),
            verdict: verdictOf(
                account,
                keyed.map(chain => chain.key),
                keyed.length > 0,
                seed,
                entropy,
            ),
        }
    })
}
