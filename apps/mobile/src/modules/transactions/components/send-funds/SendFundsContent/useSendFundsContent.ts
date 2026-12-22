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
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
} from 'react'
import { Decimal } from 'decimal.js'
import {
    useNavigationContainerRef,
    type NavigationContainerRefWithCurrent,
} from '@react-navigation/native'
import { useSelectedAccount } from '@perawallet/wallet-core-accounts'
import {
    isUniqueCollectible,
    useAssetsQuery,
} from '@perawallet/wallet-core-assets'
import {
    assetRefKey,
    type AssetRef,
} from '@perawallet/wallet-core-chain-contract'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import type { Optional } from '@perawallet/wallet-core-shared'
import { useBottomSheetResult } from '@modules/bottom-sheet'
import { useSendFunds, useSendScope } from '@modules/transactions/hooks'
import type { SendFundsStackParamList } from '@modules/transactions/routes/send-funds/types'
import { useSendFlowHardwareBack } from './useSendFlowHardwareBack'

type UseSendFundsContentResult = {
    selectedAccount: ReturnType<typeof useSelectedAccount>
    isReady: boolean
    handleFinished: () => void
    navigationRef: NavigationContainerRefWithCurrent<SendFundsStackParamList>
}

export const useSendFundsContent = (
    prefilledAsset: Optional<AssetRef>,
): UseSendFundsContentResult => {
    const assetId = prefilledAsset?.assetId
    // The store takes the asset in a layout effect, so read it on the asset's
    // own chain rather than whatever the send scope resolves to before then.
    const sendScope = useSendScope()
    const scope = useSelectedScope(prefilledAsset?.chainId ?? sendScope.chainId)
    // The amount and close-out were chosen for the account the sheet opened with,
    // and another extension page can remove that one while it is open.
    const currentAccount = useSelectedAccount()
    const [senderId] = useState(currentAccount?.id)
    const selectedAccount =
        currentAccount?.id === senderId ? currentAccount : null
    const {
        canSelectAsset,
        selectedAsset,
        setSelectedAsset,
        setCanSelectAsset,
        setAmount,
        setOnFinished,
        snapshotPrefilledDestination,
        reset,
    } = useSendFunds()
    const { dismiss } = useBottomSheetResult<void>()

    // Openers fill the recipient before the sheet mounts; remember it so the
    // close prompt and going back can tell it from one the user picked.
    useLayoutEffect(() => {
        snapshotPrefilledDestination()
    }, [snapshotPrefilledDestination])

    const navigationRef = useNavigationContainerRef<SendFundsStackParamList>()
    useSendFlowHardwareBack(navigationRef)

    const { data: assets, isFetched } = useAssetsQuery(
        scope,
        assetId ? [assetId] : [],
    )
    const asset = assetId ? assets.get(assetId) : undefined

    const [isReady, setIsReady] = useState(assetId == null)
    // Prefill the NFT amount once per asset id rather than latching a boolean —
    // `setAmount(new Decimal(1))` builds a fresh Decimal every run, and this
    // component subscribes to `amount` via `useSendFunds`, so an unguarded
    // re-run (e.g. `asset` changing identity on refetch) would set a new
    // Decimal → re-render → set again → "Maximum update depth exceeded". Keying
    // on the id instead of a boolean still re-prefills if the user switches to
    // a different pure NFT without this component unmounting.
    const prefilledAssetIdRef = useRef<Optional<string>>(undefined)

    useLayoutEffect(() => {
        if (assetId == null) return

        if (canSelectAsset) {
            setCanSelectAsset(false)
        }

        if (
            prefilledAsset &&
            (!selectedAsset ||
                assetRefKey(selectedAsset) !== assetRefKey(prefilledAsset))
        ) {
            setSelectedAsset(prefilledAsset)
        }

        // Hold the flow closed until the asset query settles. SendFundsRoutes
        // derives its initial route from whether this is a pure NFT, and React
        // Navigation reads that once at mount — so revealing the navigator
        // before the asset resolves made the entry point depend on React Query
        // cache warmth: the amount step on a cold cache, skipped straight to
        // the receiver picker on a warm one, for the very same NFT. Waiting for
        // `isFetched` settles it deterministically (a failed load leaves `asset`
        // undefined → the non-collectible InputAmount route, which has its own
        // ✕ close, so the sheet is never stranded).
        if (!isFetched) return

        // Unique collectibles have a fixed quantity of 1, so prefill
        // the amount and skip the input screen entirely.
        if (
            prefilledAssetIdRef.current !== assetId &&
            asset &&
            isUniqueCollectible(asset)
        ) {
            setAmount(new Decimal(1))
            prefilledAssetIdRef.current = assetId
        }

        setIsReady(true)
    }, [
        assetId,
        prefilledAsset,
        asset,
        isFetched,
        setCanSelectAsset,
        setSelectedAsset,
        setAmount,
        canSelectAsset,
        selectedAsset,
    ])

    const handleFinished = useCallback(() => {
        // `reset()` clears the store amount, so drop the prefill latch too —
        // otherwise re-selecting the same pure NFT on a surviving instance
        // would skip the prefill and leave the amount empty.
        prefilledAssetIdRef.current = undefined
        reset()
        dismiss()
    }, [reset, dismiss])

    useLayoutEffect(() => {
        setOnFinished(handleFinished)
    }, [handleFinished, setOnFinished])

    // The store is a module singleton that outlives this sheet, so clear it on
    // teardown and not only in `handleFinished` — `onFinished` is wired to the
    // ✕/Done buttons alone, and a backdrop press dismisses straight through
    // `remove()`. The leftover `canSelectAsset: false` then made the next Send
    // open on the previous transfer instead of asset selection, and a leftover
    // `destination` auto-advanced past the receiver picker.
    // Teardown, not mount: the deeplink and account-actions callers prefill the
    // store *before* opening the sheet, so a mount-time reset would wipe them.
    useEffect(() => () => reset(), [reset])

    return {
        selectedAccount,
        isReady,
        handleFinished,
        navigationRef,
    }
}
