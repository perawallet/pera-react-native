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
    buildAccount,
    chainAccountOf,
    deriveClaimedHdKey,
    DuplicateAccountError,
    findAddressHolder,
    findPathHolder,
    hasCustody,
    isSameAddress,
    withEnablement,
    type ChainEnabledBy,
    type LocalAccount,
    type LocalKeySeed,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import {
    hexToBytes,
    mnemonicWordsToIndices,
    zeroBytes,
} from '@perawallet/wallet-core-kms'
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'
import {
    backupAdapterFor,
    backupChainAdapters,
    type BackupChainAdapter,
} from '../../chain-adapter'
import {
    BackupAccountType,
    isChainAddressPayload,
    isChainHdAddressPayload,
    type ChainAddressPayload,
    type ChainHdAddressPayload,
    type HardwareAddressPayload,
    type HdChainAddressPayload,
    type SecretsBackupPayload,
    type StandaloneKeyAddressPayload,
} from '../models'
import type { PulledAccount } from '../restore/pullBackupItems'
import { UnsupportedBackupAccountTypeError } from '../sync/types'
import {
    assertValidAddress,
    buildHardwareAccount,
    buildMultisigAccount,
    buildWatchAccount,
    nameField,
} from './accountBuilders'
import type { ImportContext } from './types'

/** A record that carries enablement restores its entries as `'restore'`; one
 *  written before enablement was recorded restores them as created. */
export const restoreStampOf = (
    payload: PulledAccount['addressPayload'],
): ChainEnabledBy =>
    'enabledBy' in payload && payload.enabledBy !== undefined
        ? 'restore'
        : 'created'

// Only a bip39 seed derives HD children.
type HdSeed = Extract<LocalKeySeed, 'bip39'>

const buildHdWalletAccount = async (
    { kms }: ImportContext,
    adapter: BackupChainAdapter,
    seed: HdSeed,
    seedKeyId: string,
    payload: ChainHdAddressPayload,
): Promise<LocalAccount> => {
    // Derivation also commits the child key to the keystore, so no separate
    // `generateDerivedKey` call is needed here.
    const index = { account: payload.account, keyIndex: payload.keyIndex }
    const derived = await deriveClaimedHdKey(
        adapter.chainId,
        seedKeyId,
        index,
        () =>
            adapter.deriveHdAccount(kms.keyStore, seedKeyId, {
                ...index,
                derivationType: payload.derivationType,
            }),
    )
    if (derived.address !== payload.address) {
        throw new Error(
            `${payload.type} address mismatch: derived ${derived.address} != backup ${payload.address}`,
        )
    }
    return buildAccount({
        custody: {
            kind: 'local',
            seed,
            hd: { account: payload.account, keyIndex: payload.keyIndex },
        },
        chainId: adapter.chainId,
        chains: {
            [adapter.chainId]: {
                address: payload.address,
                keyPairId: derived.keyPairId,
            },
        },
        ...nameField(payload.customName),
    })
}

/**
 * Goes through the accounts package's import rather than minting keys here so
 * keystore custody stays in one place, and because some seed schemes need that
 * path's on-chain probe across derivations. Returns the accounts the wallet
 * gained, which can be more than one for a single phrase.
 */
const importFromMnemonic = async (
    {
        store,
        importAccount,
        updateAccount,
        scope,
        abortIfStopped,
    }: ImportContext,
    seed: LocalKeySeed,
    addressPayload: ChainAddressPayload,
    secretsPayload: Nullable<SecretsBackupPayload>,
): Promise<WalletAccount[]> => {
    const { type } = addressPayload
    if (
        !secretsPayload ||
        !('mnemonic' in secretsPayload) ||
        secretsPayload.type !== type
    ) {
        throw new Error(`${type} account missing mnemonic secret`)
    }
    const mnemonicIndices = mnemonicWordsToIndices(
        secretsPayload.mnemonic.split(' '),
    )
    if (!mnemonicIndices) {
        throw new Error(`${type} account has an unreadable mnemonic secret`)
    }
    let result
    try {
        result = await importAccount({
            mnemonicIndices,
            seed,
            replacesWatch: true,
            expectedAddress: addressPayload.address,
            assertCanSave: abortIfStopped,
        })
    } finally {
        zeroBytes(mnemonicIndices)
    }
    const returned = Array.isArray(result) ? result : [result]
    // An HD import is the only one that resolves to a pending handle instead
    // of accounts, and it never reaches this path.
    if (returned.some(account => !('custody' in account))) {
        throw new Error(`Unexpected non-account result for ${type} import`)
    }
    const imported = returned as WalletAccount[]
    // From the store: an account that replaced a watch one took its id.
    const match = findAddressHolder(
        store().accounts,
        scope,
        addressPayload.address,
    )
    if (!match) {
        throw new Error(`${type} import did not restore its address`)
    }
    if (addressPayload.customName) {
        updateAccount({ ...match, name: addressPayload.customName })
    }
    return imported
}

const importHdWalletAccount = async (
    context: ImportContext,
    adapter: BackupChainAdapter,
    seed: HdSeed,
    payload: ChainHdAddressPayload,
    seedKeyIdByFirstDerivedAddress: Map<string, string>,
): Promise<void> => {
    const seedKeyId = seedKeyIdByFirstDerivedAddress.get(
        payload.seedFirstDerivedAddress,
    )
    if (!seedKeyId) {
        throw new Error(
            `No parent seed for ${payload.type} (seedFirstDerivedAddress=${payload.seedFirstDerivedAddress})`,
        )
    }
    const account = await buildHdWalletAccount(
        context,
        adapter,
        seed,
        seedKeyId,
        payload,
    )
    const { chainId } = adapter
    const holder = findPathHolder(context.store().accounts, seedKeyId, {
        account: payload.account,
        keyIndex: payload.keyIndex,
    })
    // The account at this position may already exist from another chain's
    // entry, and a second one would split a single wallet account in two.
    if (!holder || chainAccountOf(holder, chainId)) {
        context.store().writeAccountOverWatch(account)
        return
    }
    context.store().writeAccountOverWatch({
        ...holder,
        chains: { ...holder.chains, [chainId]: account.chains[chainId] },
    })
}

/** Not the length of the list, which stays the same when a new account takes a
 *  watch account's place. */
const signingAccountCount = (context: ImportContext): number =>
    context.store().accounts.filter(account => !hasCustody(account, 'watch'))
        .length

/** Returns 1 when the call created the account, 0 when it added this chain's
 *  entry to the account already at that position. */
const importHdChainAccount = async (
    context: ImportContext,
    chainId: ChainId,
    payload: HdChainAddressPayload,
    seedKeyIdByFirstDerivedAddress: Map<string, string>,
): Promise<number> => {
    const seedKeyId = seedKeyIdByFirstDerivedAddress.get(
        payload.seedFirstDerivedAddress,
    )
    if (!seedKeyId) {
        throw new Error(
            `No parent seed for hdChain (seedFirstDerivedAddress=${payload.seedFirstDerivedAddress})`,
        )
    }
    const before = signingAccountCount(context)
    await context
        .store()
        .addChainAccount(
            seedKeyId,
            chainId,
            { account: payload.account, keyIndex: payload.keyIndex },
            payload.customName || undefined,
            payload.address,
            restoreStampOf(payload),
            undefined,
            true,
        )
    return signingAccountCount(context) > before ? 1 : 0
}

/** The key is hex only until it is decoded here, and the bytes are zeroed
 *  whether or not the import succeeds. The account's one secret serves every
 *  chain entry: the first imports the key and the rest join the account it
 *  created, the key's address on each chain checked against the entry before
 *  anything is written. Returns 1 when the call created the account. */
const importStandaloneKeyAccount = async (
    context: ImportContext,
    chainId: ChainId,
    payload: StandaloneKeyAddressPayload,
    secretsPayload: Nullable<SecretsBackupPayload>,
    groupHolder: Optional<WalletAccount>,
): Promise<number> => {
    if (
        groupHolder &&
        hasCustody(groupHolder, 'local') &&
        groupHolder.custody.seed === null
    ) {
        await context
            .store()
            .enableChain(groupHolder.id, chainId, restoreStampOf(payload), {
                expectedAddress: payload.address,
                replacesWatch: true,
            })
        return 0
    }
    if (!secretsPayload || !('privateKey' in secretsPayload)) {
        throw new Error('standaloneKey account missing private key secret')
    }
    const privateKey = hexToBytes(secretsPayload.privateKey)
    const before = signingAccountCount(context)
    try {
        await context
            .store()
            .importAccountFromPrivateKey(
                chainId,
                privateKey,
                payload.customName || undefined,
                payload.address,
                {
                    enabledBy: restoreStampOf(payload),
                    shouldDiscover: false,
                    replacesWatch: true,
                },
            )
    } finally {
        zeroBytes(privateKey)
    }
    return signingAccountCount(context) > before ? 1 : 0
}

/** A watch account on several chains comes as one entry per chain; the first
 *  creates the account and the rest join it. False when there is none to join,
 *  or the slot already holds another address, which then stays as it is. */
const attachWatchChain = (
    context: ImportContext,
    holder: Optional<WalletAccount>,
    chainId: ChainId,
    address: string,
): boolean => {
    if (
        !holder ||
        !hasCustody(holder, 'watch') ||
        chainAccountOf(holder, chainId) !== undefined
    )
        return false
    assertValidAddress(chainId, address)
    context.store().writeAccountOverWatch({
        ...holder,
        chains: {
            ...holder.chains,
            [chainId]: withEnablement({ address }, 'created'),
        },
    })
    return true
}

/** A hardware account on several chains comes as one entry per chain; the
 *  entry joins the account its record restored or already shares an address
 *  with. Never another account at the same device position: a device id can
 *  name a model or be shared by passphrase seeds, and a restore has no device
 *  to read the seed from, so that entry is its own account. */
const attachHardwareChain = (
    context: ImportContext,
    groupHolder: Optional<WalletAccount>,
    chainId: ChainId,
    payload: HardwareAddressPayload,
): boolean => {
    if (
        !groupHolder ||
        !hasCustody(groupHolder, 'hardware') ||
        chainAccountOf(groupHolder, chainId) !== undefined
    )
        return false
    assertValidAddress(chainId, payload.address)
    context.store().writeAccountOverWatch({
        ...groupHolder,
        chains: {
            ...groupHolder.chains,
            [chainId]: withEnablement({ address: payload.address }, 'created'),
        },
    })
    return true
}

export const chainOf = (
    context: ImportContext,
    account: PulledAccount,
): ChainId => account.chain ?? context.scope.chainId

/** The account now holding the entry's address, which the rest of its group
 *  join. */
export const holderOf = (
    context: ImportContext,
    account: PulledAccount,
): Optional<WalletAccount> => {
    const chainId = chainOf(context, account)
    return context.store().accounts.find(held => {
        const address = chainAccountOf(held, chainId)?.address
        return (
            address !== undefined &&
            isSameAddress(chainId, address, account.address)
        )
    })
}

/** An entry without a name keeps the one the store gave the account. */
const adoptBackupName = (
    context: ImportContext,
    holder: WalletAccount,
    { addressPayload }: PulledAccount,
): void => {
    if (!('customName' in addressPayload)) return
    // Watching an address and signing for it are two accounts, each with its
    // own name.
    if (
        (addressPayload.type === BackupAccountType.watch) !==
        hasCustody(holder, 'watch')
    )
        return
    const name = addressPayload.customName
    if (!name || holder.name === name) return
    context.store().writeAccountOverWatch({ ...holder, name })
}

/** Watching an address must not keep the backup's key for it off the device. */
export const givesWayTo = (
    holder: WalletAccount,
    { addressPayload }: PulledAccount,
): boolean =>
    hasCustody(holder, 'watch') &&
    addressPayload.type !== BackupAccountType.watch &&
    addressPayload.type !== BackupAccountType.hdSeed

/**
 * Returns how many accounts the wallet gained — possibly several for one
 * recovery phrase, none for an hdSeed address entry. Throws
 * `DuplicateAccountError` for an address the wallet already holds, which the
 * caller counts apart from a real failure. An account that signs takes the
 * place of a watch account at its address.
 */
export const importAccountEntry = async (
    context: ImportContext,
    account: PulledAccount,
    seedKeyIdByFirstDerivedAddress: Map<string, string>,
    groupHolder: Optional<WalletAccount>,
): Promise<number> => {
    const { address, addressPayload, secretsPayload } = account
    const chainId = chainOf(context, account)
    const holder = holderOf(context, account)
    if (holder && !givesWayTo(holder, account)) {
        adoptBackupName(context, holder, account)
        throw new DuplicateAccountError(address)
    }

    if (isChainAddressPayload(addressPayload)) {
        if (!backupChainAdapters.has(chainId)) {
            throw new UnsupportedBackupAccountTypeError(
                addressPayload.type,
                chainId,
            )
        }
        return importChainAccount(
            context,
            backupAdapterFor(chainId),
            addressPayload,
            secretsPayload,
            seedKeyIdByFirstDerivedAddress,
        )
    }

    switch (addressPayload.type) {
        case BackupAccountType.hdSeed: {
            // Seeds are persisted in the pre-pass (the secret rides on
            // secrets/<firstDerivedAddress>). A standalone hdSeed address entry
            // only appears when its first account was removed — nothing to
            // create.
            return 0
        }

        case BackupAccountType.hardware: {
            if (
                attachHardwareChain(
                    context,
                    groupHolder,
                    chainId,
                    addressPayload,
                )
            )
                return 0
            context
                .store()
                .writeAccountOverWatch(
                    buildHardwareAccount(chainId, addressPayload),
                )
            return 1
        }

        case BackupAccountType.watch: {
            if (attachWatchChain(context, groupHolder, chainId, address))
                return 0
            context
                .store()
                .writeAccountOverWatch(
                    buildWatchAccount(chainId, addressPayload),
                )
            return 1
        }

        case BackupAccountType.multisig: {
            context
                .store()
                .writeAccountOverWatch(
                    buildMultisigAccount(chainId, addressPayload),
                )
            return 1
        }

        case BackupAccountType.hdChain: {
            return importHdChainAccount(
                context,
                chainId,
                addressPayload,
                seedKeyIdByFirstDerivedAddress,
            )
        }

        case BackupAccountType.standaloneKey: {
            return importStandaloneKeyAccount(
                context,
                chainId,
                addressPayload,
                secretsPayload,
                groupHolder,
            )
        }

        default: {
            const unhandled: never = addressPayload
            throw new Error(
                `Unhandled backup item: ${JSON.stringify(unhandled)}`,
            )
        }
    }
}

/** Decoded by the chain's adapter alone: a kind it doesn't define fails here
 *  rather than restoring as some other kind. */
const importChainAccount = async (
    context: ImportContext,
    adapter: BackupChainAdapter,
    addressPayload: ChainAddressPayload,
    secretsPayload: Nullable<SecretsBackupPayload>,
    seedKeyIdByFirstDerivedAddress: Map<string, string>,
): Promise<number> => {
    const local = adapter.localKindOf(addressPayload.type)
    if (!local) {
        throw new UnsupportedBackupAccountTypeError(
            addressPayload.type,
            adapter.chainId,
        )
    }
    if (!local.isHd) {
        if (isChainHdAddressPayload(addressPayload)) {
            throw new Error(
                `${addressPayload.type} item names a parent seed for a single key`,
            )
        }
        const imported = await importFromMnemonic(
            context,
            local.seed,
            addressPayload,
            secretsPayload,
        )
        return imported.length
    }
    if (!isChainHdAddressPayload(addressPayload)) {
        throw new Error(`${addressPayload.type} item records no parent seed`)
    }
    if (local.seed !== 'bip39') {
        throw new Error(`${addressPayload.type} item names no HD seed`)
    }
    await importHdWalletAccount(
        context,
        adapter,
        local.seed,
        addressPayload,
        seedKeyIdByFirstDerivedAddress,
    )
    return 1
}
