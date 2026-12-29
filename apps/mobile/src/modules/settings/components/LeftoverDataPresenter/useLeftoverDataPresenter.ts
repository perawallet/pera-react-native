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

import { useEffect, useRef } from 'react'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import { useBottomSheet } from '@modules/bottom-sheet'
import { useLeftoverDataStore } from '@modules/settings/hooks/useLeftoverDataStore'
import type { LeftoverDataRetry } from '@modules/settings/utils/leftoverDataRetry'
import { leftoverDataSheetRequest } from '@modules/settings/utils/leftoverDataSheet'

const drop = (retry: LeftoverDataRetry) => {
    retry.dispose()
    useLeftoverDataStore.getState().setRetry(null)
}

/** Mount after `<BottomSheetManager />`, so its host is registered first. */
export const useLeftoverDataPresenter = (): void => {
    const { request } = useBottomSheet()
    const retry = useLeftoverDataStore(state => state.retry)
    const presentedRef = useRef<Nullable<LeftoverDataRetry>>(null)

    useEffect(() => {
        if (!retry || presentedRef.current === retry) return
        if (retry.isRevoked()) {
            drop(retry)
            return
        }
        presentedRef.current = retry
        request(leftoverDataSheetRequest(retry))
            .then(() => useLeftoverDataStore.getState().setRetry(null))
            .catch((error: unknown) => {
                logger.warn('Could not show the leftover data notice', {
                    error,
                })
                drop(retry)
            })
    }, [retry, request])

    // Leaving the screen ends the offer, even if the sheet never painted.
    useEffect(
        () => () => {
            const held = useLeftoverDataStore.getState().retry
            if (held) drop(held)
        },
        [],
    )
}
