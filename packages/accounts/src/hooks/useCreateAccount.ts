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

import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    clearProvisionalSeed,
    KeyNotFoundError,
    markSeedProvisional,
    readProvisionalSeeds,
    useKMS,
} from '@perawallet/wallet-core-kms'
import {
    generateOrderedUniqueId,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { getKeystoreStore } from '@perawallet/wallet-extension-provider'
import {
    removeUnclaimedKeys,
    useAccountsStore,
    withDefaultChains,
    withWatchReplaced,
} from '../store'
import type { WalletAccount } from '../models'
import { NoHdSeedError } from '../errors'
import { buildAccount } from '../credentials'
import { accountKeyIds, keyAncestors } from '../credentials/keyAncestry'
import { getPasskeyAnchorSeedIds } from '../import-session/provisionalImportSeeds'
import { isSeedSweepSupported } from '../import-session/isSeedSweepSupported'
import {
    accountsChainAdapters,
    deriveHdAccount,
    requireSingleKeyAccounts,
    type LocalKeySeed,
} from '../chain-adapter'
import {
    setPendingAccountRollback,
    clearPendingAccountRollback,
    settlePendingAccountRollback,
    waitForRunningRollbacks,
} from '../store/pendingAccountCreation'

// A seed that could not be removed keeps its mark, for the next launch to retry.
const clearMarkIfRemoved = (seedId: string): void => {
    const isListed = getKeystoreStore().state.keys.some(
        key => key.id === seedId,
    )
    if (!isListed) clearProvisionalSeed(seedId)
}

// Only this account's seeds: another draft's mark has to stay.
const clearSavedSeedMarks = (account: WalletAccount): void => {
    const marked = readProvisionalSeeds()
    if (marked.length === 0) return
    const saved = keyAncestors(
        accountKeyIds([account]),
        getKeystoreStore().state.keys,
    )
    marked.filter(seedId => saved.has(seedId)).forEach(clearProvisionalSeed)
}

export const useCreateAccount = (scope: ChainScope) => {
    const setAccounts = useAccountsStore(state => state.setAccounts)
    // Every removal here rolls back a seed minted moments ago that no account
    // can hold, so it must not wait on the accounts store: a write-blocked
    // store is exactly when the rollback runs, and a refusing resolver would
    // leave the new seed on disk.
    const { getKey, createHDWalletKey, removeKeyAndChildren } = useKMS({
        getPasskeyAnchorSeedIds,
    })

    const removeNewSeed = async (seedId: string): Promise<void> => {
        try {
            await removeKeyAndChildren(seedId)
        } finally {
            clearMarkIfRemoved(seedId)
        }
    }

    // Returns the stored record, which the store named if `newAccount` had no name.
    const saveAndUpdateAccounts = async (
        newAccount: WalletAccount,
    ): Promise<WalletAccount> => {
        // We get the state fresh to avoid stale captures
        const currentAccounts = useAccountsStore.getState().accounts
        const nextAccounts = [...currentAccounts, newAccount]
        // Cleared first, with nothing awaited in between: a kill here leaves
        // an unused seed, never a mark on the seed of a saved account.
        clearSavedSeedMarks(newAccount)
        setAccounts(nextAccounts)
        clearPendingAccountRollback()
        return (
            useAccountsStore
                .getState()
                .accounts.find(account => account.id === newAccount.id) ??
            newAccount
        )
    }

    // Pure derivation primitive: given a seed that's already in the keystore,
    // derive the child at (account, keyIndex) and build the WalletAccount.
    // Skips `getKey()` so it's safe to call right after `createHDWalletKey`
    // in the same React tick — the keystore snapshot from `useKeystoreKeys`
    // would still be stale, but `kmsCore` reads the live store.
    const buildHdWalletAccountForSeed = async ({
        seedKeyId,
        account,
        keyIndex,
    }: {
        seedKeyId: string
        account: number
        keyIndex: number
    }): Promise<WalletAccount> => {
        const derived = await deriveHdAccount(scope, seedKeyId, {
            account,
            keyIndex,
        })
        if (!derived.publicKey) throw new NoHdSeedError(seedKeyId)

        const { chainId } = scope
        return buildAccount({
            custody: {
                kind: 'local',
                seed: 'bip39',
                hd: { account, keyIndex },
            },
            chainId,
            chains: {
                [chainId]: {
                    address: derived.address,
                    keyPairId: derived.keyPairId,
                },
            },
        })
    }

    const buildHdWalletAccount = async ({
        walletId,
        account,
        keyIndex,
    }: {
        walletId?: string
        account: number
        keyIndex: number
    }): Promise<WalletAccount> => {
        const rootWalletId = walletId ?? generateOrderedUniqueId()
        let seedKeyId: Optional<string> = getKey(rootWalletId)?.id
        let createdNewSeed = false
        // A wallet the caller named may already hold accounts.
        const isMarked = walletId === undefined && isSeedSweepSupported()

        try {
            if (isMarked) await markSeedProvisional(rootWalletId)
            if (!seedKeyId) {
                const result = await createHDWalletKey({ id: rootWalletId })
                seedKeyId = result.seedKey.id
                createdNewSeed = true
            }

            if (!seedKeyId) throw new NoHdSeedError(rootWalletId)

            if (!createdNewSeed) await settlePendingAccountRollback()
            const earlierKeyIds = new Set(
                getKeystoreStore().state.keys.map(key => key.id),
            )

            const newAccount = await withDefaultChains(
                await buildHdWalletAccountForSeed({
                    seedKeyId,
                    account,
                    keyIndex,
                }),
            )

            const addedKeyIds = accountKeyIds([newAccount]).filter(
                id => !earlierKeyIds.has(id),
            )
            if (createdNewSeed) {
                setPendingAccountRollback(() => removeNewSeed(rootWalletId))
            } else if (addedKeyIds.length > 0) {
                setPendingAccountRollback(() =>
                    removeUnclaimedKeys(addedKeyIds),
                )
            }

            return newAccount
        } catch (error) {
            if (createdNewSeed) {
                await removeNewSeed(rootWalletId).catch(() => {})
            } else if (isMarked) {
                clearMarkIfRemoved(rootWalletId)
            }
            throw error
        }
    }

    /** Mints an unsaved account of one of the chain's single-key kinds. */
    const buildSingleKeyAccount = async ({
        seed,
        id,
    }: {
        seed: LocalKeySeed
        id?: string
    }): Promise<WalletAccount> => {
        const singleKeyAccounts = requireSingleKeyAccounts(
            accountsChainAdapters.get(scope.chainId),
        )
        // Named here so it can be marked before the chain saves it. A passed
        // id may name a seed accounts already use.
        const markedId =
            id === undefined && isSeedSweepSupported()
                ? generateOrderedUniqueId()
                : undefined
        if (markedId !== undefined) await markSeedProvisional(markedId)
        let minted
        try {
            minted = await singleKeyAccounts.create(
                { seed, id: id ?? markedId },
                scope,
            )
        } catch (error) {
            if (markedId !== undefined) clearMarkIfRemoved(markedId)
            throw error
        }
        if (minted.isNewSeed) {
            const { seedKeyId } = minted
            setPendingAccountRollback(() => removeNewSeed(seedKeyId))
        }
        return minted.account
    }

    const assertKeysHeld = async (account: WalletAccount): Promise<void> => {
        // A draft can wait on screen while a rollback of another draft of the
        // same HD slot removes their shared keys. Stored without them, the
        // account could receive funds and never sign.
        await waitForRunningRollbacks()
        const heldKeyIds = new Set(
            getKeystoreStore().state.keys.map(key => key.id),
        )
        const missingKeyId = accountKeyIds([account]).find(
            id => !heldKeyIds.has(id),
        )
        if (missingKeyId !== undefined) throw new KeyNotFoundError(missingKeyId)
    }

    const saveAccount = async (account: WalletAccount) => {
        await assertKeysHeld(account)
        await saveAndUpdateAccounts(account)
    }

    /** `saveAccount`, in place of a watch account that holds its address. */
    const saveAccountOverWatch = async (
        account: WalletAccount,
    ): Promise<void> => {
        await assertKeysHeld(account)
        const nextAccounts = withWatchReplaced(
            useAccountsStore.getState().accounts,
            account,
        ).accounts
        clearSavedSeedMarks(account)
        setAccounts(nextAccounts)
        clearPendingAccountRollback()
    }

    const createHdWalletAccount = async (params: {
        walletId?: string
        account: number
        keyIndex: number
    }) => {
        const newAccount = await buildHdWalletAccount(params)
        return saveAndUpdateAccounts(newAccount)
    }

    const createHdWalletAccountForSeed = async (params: {
        seedKeyId: string
        account: number
        keyIndex: number
    }) => {
        // An account for an already-stored seed gets the chains a phrase import
        // gets: discovery never crosses chain families, so one left off stays off.
        const newAccount = await withDefaultChains(
            await buildHdWalletAccountForSeed(params),
        )
        return saveAndUpdateAccounts(newAccount)
    }

    const createSingleKeyAccount = async (params: {
        seed: LocalKeySeed
        id?: string
    }) => {
        const newAccount = await buildSingleKeyAccount(params)
        return saveAndUpdateAccounts(newAccount)
    }

    return {
        createHdWalletAccount,
        createHdWalletAccountForSeed,
        createSingleKeyAccount,
        buildHdWalletAccount,
        buildHdWalletAccountForSeed,
        buildSingleKeyAccount,
        saveAccount,
        saveAccountOverWatch,
    }
}
