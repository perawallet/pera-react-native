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

import { Decimal } from 'decimal.js'
import {
    isNativeAsset,
    type AssetPrice,
    type AssetRef,
} from '@perawallet/wallet-core-chain-contract'
import { hasPeraBackend } from '@perawallet/wallet-core-config'
import { percentChange, type Nullable } from '@perawallet/wallet-core-shared'
import { fetchPublicAssetDetails } from '../assets/api'
import { algorandAssetIdOf } from '../assets/asset-ref'
import { algorandDescriptor } from '../descriptor'
import { fetchAssetPrices } from './endpoints'
import { algorandScope, type AlgorandNetworkId } from '../network-id'

const changeSince24hAgo = (
    now: Decimal,
    usdValue24hAgo: Nullable<string> | undefined,
): Decimal | undefined => {
    if (!usdValue24hAgo) return undefined
    // An unreadable move must never take the price down with it.
    try {
        const ago = new Decimal(usdValue24hAgo)
        return ago.isZero() ? undefined : percentChange(ago, now)
    } catch {
        return undefined
    }
}

const toChange = (
    value: number | string | null | undefined,
): Decimal | undefined =>
    value === null || value === undefined ? undefined : new Decimal(value)

const fetchNativePrice = async (
    ref: AssetRef,
    network: AlgorandNetworkId,
): Promise<AssetPrice[]> => {
    const details = await fetchPublicAssetDetails(ref.assetId, network)
    if (!details.usd_value) return []
    const usdPrice = new Decimal(details.usd_value)
    return [
        {
            assetRef: ref,
            usdPrice,
            usdChange24hPercent: changeSince24hAgo(
                usdPrice,
                details.usd_value_24_hour_ago,
            ),
        },
    ]
}

// The endpoint answers every requested id; `price: null` means "no price
// known", not a transport gap, so it is left out rather than priced 0.
const fetchTokenPrices = async (
    refs: AssetRef[],
    network: AlgorandNetworkId,
): Promise<AssetPrice[]> => {
    const response = await fetchAssetPrices(
        refs.map(ref => ref.assetId),
        network,
    )
    const refById = new Map(refs.map(ref => [ref.assetId, ref]))
    return response.flatMap(row => {
        const assetRef = refById.get(row.asset_id)
        return assetRef && row.price !== null
            ? [
                  {
                      assetRef,
                      usdPrice: new Decimal(row.price),
                      usdChange24hPercent: toChange(
                          row.last_24_hours_usd_price_change_percentage,
                      ),
                  },
              ]
            : []
    })
}

export const fetchPeraUsdPrices = async (
    refs: AssetRef[],
    network: AlgorandNetworkId,
): Promise<AssetPrice[]> => {
    for (const ref of refs) algorandAssetIdOf(ref)
    // No Pera backend on this network: both endpoints below would only throw.
    if (!hasPeraBackend(algorandScope(network))) return []

    const native = refs.filter(ref => isNativeAsset(ref, algorandDescriptor))
    const tokens = refs.filter(ref => !isNativeAsset(ref, algorandDescriptor))
    const [nativePrices, tokenPrices] = await Promise.all([
        native.length > 0
            ? fetchNativePrice(native[0], network)
            : Promise.resolve([]),
        tokens.length > 0
            ? fetchTokenPrices(tokens, network)
            : Promise.resolve([]),
    ])
    return [...nativePrices, ...tokenPrices]
}
