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

import { useMemo } from 'react'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { useDiscoverProjectsQuery } from '@perawallet/wallet-core-projects'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { useNetworkStatus } from '@modules/network'
import type { DiscoverDapp } from '../types'
import { discoverPlatform } from '../utils/discoverPlatform'
import { TOP_DAPPS_COUNT } from '../utils/discoverLayout'
import {
    toDiscoverDapp,
    uniqueDappsByUrl,
    verifiedDappUrls,
} from '../utils/toDiscoverDapp'
import { useDiscoverCaip2s } from './useDiscoverCaip2s'

export type UseTopDappsResult = {
    dapps: DiscoverDapp[]
    count: number
    verifiedUrls: ReadonlySet<string>
    isLoading: boolean
    isError: boolean
    /** Nothing loaded yet, and there is no connection to load it with. */
    isOffline: boolean
    refetch: () => Promise<unknown>
}

export const useTopDapps = (chainId: Nullable<ChainId>): UseTopDappsResult => {
    const caip2s = useDiscoverCaip2s(chainId ? [chainId] : [])
    const { hasInternet } = useNetworkStatus()
    const query = useDiscoverProjectsQuery({
        platform: discoverPlatform(),
        chains: caip2s,
        isEnabled: caip2s.length > 0,
    })
    const listedDapps = useMemo(
        () =>
            uniqueDappsByUrl(
                (query.data ?? []).flatMap(project => {
                    const dapp = toDiscoverDapp(project)
                    return dapp === null ? [] : [dapp]
                }),
            ),
        [query.data],
    )
    const dapps = useMemo(
        () => listedDapps.slice(0, TOP_DAPPS_COUNT),
        [listedDapps],
    )
    const verifiedUrls = useMemo(
        () => verifiedDappUrls(query.data ?? []),
        [query.data],
    )
    return {
        dapps,
        count: listedDapps.length,
        verifiedUrls,
        isLoading: query.isLoading,
        isError: query.isError,
        isOffline:
            query.data === undefined &&
            (query.isPaused || (query.isError && !hasInternet)),
        refetch: () => query.refetch(),
    }
}
