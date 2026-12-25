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

import { useCallback } from 'react'
import type { MultisigSignRequest } from '@perawallet/wallet-core-multisig'
import { usePendingSignaturesSheetStore } from '../stores/usePendingSignaturesSheetStore'
import { useMultisigCosignDispatch } from './useMultisigCosignDispatch'

export type UseHandleMultisigSignTapResult = (
    signRequest: MultisigSignRequest,
) => void

/**
 * A tap on a multisig-sign inbox item is itself the sign intent when the
 * cosigns can be dispatched straight away; otherwise the pending-signatures
 * sheet opens and owns the flow.
 */
export const useHandleMultisigSignTap = (): UseHandleMultisigSignTapResult => {
    const dispatch = useMultisigCosignDispatch()
    const openSheet = usePendingSignaturesSheetStore(state => state.openSheet)

    return useCallback(
        (signRequest: MultisigSignRequest) => {
            const result = dispatch(signRequest)
            if (result.kind === 'needsSheet') {
                openSheet(signRequest.id, result.chainId)
            }
        },
        [dispatch, openSheet],
    )
}
