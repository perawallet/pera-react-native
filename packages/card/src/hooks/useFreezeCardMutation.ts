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
import type { Nullable } from '@perawallet/wallet-core-shared'
import { freezeCard } from '../api/card'
import { CardStatus, type Card } from '../models/card'
import { useCardStore } from '../store'
import { cardMutationKeys, cardQueryKeys } from './querykeys'
import { toCardMutationResult, type CardMutationResult } from './types'

export type UseFreezeCardMutationResult = CardMutationResult<void>

export const useFreezeCardMutation = (
    scope: ChainScope,
): UseFreezeCardMutationResult => {
    const queryClient = useQueryClient()

    const mutation = useMutation<void, Error, void>({
        mutationKey: cardMutationKeys.freeze,
        mutationFn: () => freezeCard({ scope }),
        throwOnError: false,
        onSuccess: async () => {
            // A status read already running can carry the status from before
            // this change, and with no card cached the invalidation joins it.
            await queryClient.cancelQueries({
                queryKey: cardQueryKeys.status(scope),
            })
            // On success, reflect the frozen state in the cache so dependent UI
            // (the Card Frozen banner) updates immediately; the invalidation
            // then reconciles with the server.
            queryClient.setQueryData<Nullable<Card>>(
                cardQueryKeys.status(scope),
                prev => (prev ? { ...prev, status: CardStatus.Frozen } : prev),
            )
            useCardStore.getState().setLastKnownStatus(CardStatus.Frozen)
            void queryClient.invalidateQueries({
                queryKey: cardQueryKeys.status(scope),
            })
        },
    })

    return toCardMutationResult(mutation)
}
