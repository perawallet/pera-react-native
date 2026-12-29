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

// What a Pera 6 store says the upgrade must produce, read from the raw native
// payload so that no app code decides what was there before.

import type { AccountKind } from '../release-fixtures/drivers/contract.js'
import type { CapturedLegacyStore } from '../release-fixtures/snapshot.js'
import type { HeldAccount, UpgradeSummary } from './summary.js'

export interface LegacySecret {
    /** `legacy/account-key/<address>` or `legacy/hd-wallet/<walletId>`. */
    id: string
    kind: 'algo25' | 'hd'
}

interface BridgedRead {
    status: 'read' | 'absent' | 'failed'
}

interface RawAccount {
    address: string
    type?: string
    secretKey: BridgedRead
    hdWalletId?: string | null
    ledger?: object | null
    joint?: { threshold?: number | null; participants: string[] } | null
    authAddress?: string | null
}

interface RawWallet {
    walletId: string
    entropy: BridgedRead
}

interface RawPasskey {
    credentialId: string
    address: string
    siteUrl?: string | null
    userName?: string | null
}

interface RawLegacyData {
    accounts: RawAccount[]
    hdWallets: RawWallet[]
    passkeys: RawPasskey[]
}

const CREDENTIAL_ID_BYTES = 32
const HEX_CREDENTIAL_ID = /^[0-9a-f]{64}$/i

const dataOf = (legacy: CapturedLegacyStore): RawLegacyData =>
    legacy.data as RawLegacyData

export const legacySecretsOf = (
    legacy: CapturedLegacyStore,
): LegacySecret[] => {
    const { accounts, hdWallets } = dataOf(legacy)
    return [
        ...accounts
            .filter(account => account.secretKey.status !== 'absent')
            .map(account => ({
                id: `legacy/account-key/${account.address}`,
                kind: 'algo25' as const,
            })),
        ...hdWallets
            .filter(wallet => wallet.entropy.status !== 'absent')
            .map(wallet => ({
                id: `legacy/hd-wallet/${wallet.walletId}`,
                kind: 'hd' as const,
            })),
    ]
}

const kindOf = (account: RawAccount): AccountKind => {
    if (account.type === 'watch') return 'watch'
    if (account.joint) return 'joint'
    if (account.ledger) return 'ledger'
    if (account.hdWalletId) return 'hd'
    return account.secretKey.status === 'absent' ? 'watch' : 'algo25'
}

/** Pera 6 stored credential ids as hex, base64 or base64url; the keystore uses standard base64. */
const standardCredentialId = (credentialId: string): string | undefined => {
    const bytes = Buffer.from(
        credentialId,
        HEX_CREDENTIAL_ID.test(credentialId) ? 'hex' : 'base64',
    )
    return bytes.length === CREDENTIAL_ID_BYTES
        ? bytes.toString('base64')
        : undefined
}

export const summarizeLegacyStore = (
    legacy: CapturedLegacyStore,
): UpgradeSummary => {
    const { accounts, hdWallets, passkeys } = dataOf(legacy)
    const wallets = new Map(
        hdWallets.map(wallet => [wallet.walletId, wallet.entropy.status]),
    )
    const materialOf = (account: RawAccount): BridgedRead['status'] =>
        account.hdWalletId
            ? (wallets.get(account.hdWalletId) ?? 'absent')
            : account.secretKey.status
    // Only algo25 and hd accounts import with a key. Importing one as a watch
    // account after a failed read would be the bug, so nothing is expected of it.
    const readable = accounts.filter(account => {
        const kind = kindOf(account)
        return !(
            (kind === 'algo25' || kind === 'hd') &&
            materialOf(account) === 'failed'
        )
    })

    // LocalNet does not know a mainnet rekey, so a rekeyed account cannot be judged by signing.
    const signsWithOwnKey = new Set(
        readable
            .filter(account => {
                const kind = kindOf(account)
                return (
                    (kind === 'algo25' || kind === 'hd') &&
                    !account.authAddress &&
                    materialOf(account) === 'read'
                )
            })
            .map(account => account.address),
    )
    const canSign = (account: RawAccount): boolean => {
        if (signsWithOwnKey.has(account.address)) return true
        const { joint, authAddress } = account
        if (!joint?.threshold || authAddress) return false
        return (
            joint.participants.filter(address => signsWithOwnKey.has(address))
                .length >= joint.threshold
        )
    }

    const held: HeldAccount[] = readable.map(account => ({
        address: account.address,
        kind: kindOf(account),
        keyPairId: null,
        canSign: canSign(account),
    }))
    const hdAddresses = new Set(
        held
            .filter(account => account.kind === 'hd')
            .map(account => account.address),
    )
    const passkeyIds = passkeys
        .filter(
            passkey =>
                passkey.siteUrl &&
                passkey.userName &&
                hdAddresses.has(passkey.address),
        )
        .map(passkey => standardCredentialId(passkey.credentialId))
        .filter(id => id !== undefined)
    const secrets = legacySecretsOf(legacy)

    return {
        accounts: held,
        passkeyIds: [...new Set(passkeyIds)],
        secretIds: secrets.map(secret => secret.id),
        secretKinds: Object.fromEntries(
            secrets.map(secret => [secret.id, secret.kind]),
        ),
    }
}
