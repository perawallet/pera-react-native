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

import { skipToken, useQuery } from '@tanstack/react-query'
import { fetchMe } from '@perawallet/wallet-extension-pq-enterprise'
import { withPqeSession } from '../api/session'
import { usePqeStore } from '../store/store'
import { pqeQueryKeys } from './querykeys'

export type UsePqeMeQueryResult = {
    /** False until the workspace answers, so admin actions never flash on. */
    isAdmin: boolean
}

/** Off without `isEnabled`, so a screen can call it for any account. */
export const usePqeMeQuery = (isEnabled: boolean): UsePqeMeQueryResult => {
    const credentialId = usePqeStore(state => state.connection?.credentialId)
    const { data } = useQuery({
        queryKey: pqeQueryKeys.me(credentialId),
        queryFn:
            isEnabled && credentialId
                ? () => withPqeSession(fetchMe)
                : skipToken,
    })
    return {
        isAdmin: data?.roles.some(grant => grant.role === 'admin') ?? false,
    }
}
