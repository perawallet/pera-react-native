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

import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    fetchAndPersistAssets,
    getAssetById,
} from '@perawallet/wallet-core-assets'
import {
    DatabaseClearedError,
    openDatabaseSession,
} from '@perawallet/wallet-core-database'
import { logger } from '@perawallet/wallet-core-shared'
import { addAccountToken, insertAssetHolding } from '../db'
import { TokenMetadataUnavailableError } from '../errors'
import { fetchAndPersistAccount } from '../sync/account-syncer'
import { useHiddenTokensStore } from '../store/hiddenTokens'
import { useKeptTokensStore } from '../store/keptTokens'
import { invalidateAccountQueriesForAddresses } from './querykeys'

type AddTokenVariables = {
    accountAddress: string
    scope: ChainScope
    assetId: string
}

export type UseAddTokenMutationResult = {
    addToken: (variables: AddTokenVariables) => Promise<void>
}

/** Adds a token on a chain without opt-in: a local record, no transaction. */
export const useAddTokenMutation = (): UseAddTokenMutationResult => {
    const queryClient = useQueryClient()
    const { mutateAsync } = useMutation({
        throwOnError: false,
        meta: {
            isExpectedFailure: (error: unknown) =>
                error instanceof DatabaseClearedError,
        },
        mutationFn: async ({
            accountAddress,
            scope,
            assetId,
        }: AddTokenVariables) => {
            const session = openDatabaseSession()
            await fetchAndPersistAssets([assetId], scope)
            const asset = await getAssetById({ assetId, scope })
            // First: a wipe leaves no asset to find either.
            session.assertOpen()
            // The sync skips a token it can't read rather than throwing.
            if (!asset) {
                throw new TokenMetadataUnavailableError(assetId)
            }
            await session.write(() =>
                addAccountToken({ accountAddress, scope, assetId }),
            )
            session.assertOpen()
            // Adding a token is asking to see it: unhidden, and listed even
            // if Pera flags it. A swap or a purchase adds its token here too.
            useHiddenTokensStore.getState().setTokenHidden({
                address: accountAddress,
                scope,
                assetId,
                isHidden: false,
            })
            useKeptTokensStore.getState().setTokenKept({
                address: accountAddress,
                scope,
                assetId,
                isKept: true,
            })
            await session.write(() =>
                insertAssetHolding({ accountAddress, assetId, scope }),
            )
            session.assertOpen()
            // The change signal won't flag an account the add didn't touch on
            // chain, so a token already held would show zero until its next transfer.
            await fetchAndPersistAccount(accountAddress, scope, {
                isPriority: true,
            }).catch((error: unknown) => {
                if (error instanceof DatabaseClearedError) return
                logger.warn('Account read after adding a token failed', {
                    scope,
                    assetId,
                    error,
                })
            })
        },
        onSuccess: (_data, { accountAddress }) => {
            invalidateAccountQueriesForAddresses(queryClient, [accountAddress])
        },
    })
    return { addToken: mutateAsync }
}
