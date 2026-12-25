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

import { useCallback, useRef } from 'react'
import { useAllAccounts } from '@perawallet/wallet-core-accounts'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { getSelectedScope } from '@perawallet/wallet-core-chain-shared'
import {
    ACTIONABLE_SIGN_REQUEST_STATUSES,
    type MultisigSignRequest,
} from '@perawallet/wallet-core-multisig'
import { logger } from '@perawallet/wallet-core-shared'
import { useSigningRequest } from '@perawallet/wallet-core-signing'
import { useCapableChainId } from '@hooks/useCapableChainIds'
import { useLanguage } from '@hooks/useLanguage'
import { useToast } from '@hooks/useToast'
import { buildMultisigCosignRequest } from '../utils/buildMultisigCosignRequest'
import { chainIdOfMultisigSignRequest } from '../utils/chainIdOfJointAccount'
import { getInFlightCosignAddresses } from '../utils/getInFlightCosignAddresses'
import { getLocalUnsignedSigners } from '../utils/getLocalUnsignedSigners'
import { selectCosignDispatchAddresses } from '../utils/selectCosignDispatchAddresses'
import { getSignedResponseCount } from '../utils/signRequestStatus'
import { splitLocalUnsignedSigners } from '../utils/splitLocalUnsignedSigners'

export type CosignDispatchResult =
    /**
     * Ids of the cosign `SignRequest`s added to the queue. Empty when nothing
     * was left to add: the needed signatures are already in flight or in.
     */
    | { kind: 'dispatched'; requestIds: string[] }
    /** The pending-signatures sheet owns this request. */
    | { kind: 'needsSheet'; chainId: ChainId }
    /** A cosign failed validation; the user was told. */
    | { kind: 'notActionable' }

export type UseMultisigCosignDispatchResult = (
    signRequest: MultisigSignRequest,
) => CosignDispatchResult

/**
 * Batch-dispatches a `multisig-cosign` SignRequest per signer still needed
 * (capped at the threshold) when the only unsigned local participants hold a
 * local key, and lets the signing pipeline own the review sheet.
 *
 * Anything else belongs to the pending-signatures sheet. That includes the
 * mixed case (local key AND hardware unsigned): dispatching the local-key
 * cosigns here would surface a review sheet *under* the pending sheet with no
 * explicit Sign tap. Hardware (Ledger) participants are never dispatched here:
 * their per-row Sign button is the only entry point that fires a device prompt.
 */
export const useMultisigCosignDispatch =
    (): UseMultisigCosignDispatchResult => {
        const fallbackChainId = useCapableChainId('multisig')
        const accounts = useAllAccounts()
        const { addSignRequest, pendingSignRequests } = useSigningRequest()
        const { t } = useLanguage()
        const { errorToast } = useToast()

        // A caller can dispatch after an await, past the render it was handed;
        // a stale queue would miss a cosign already in flight.
        const pendingRef = useRef(pendingSignRequests)
        pendingRef.current = pendingSignRequests

        return useCallback(
            (signRequest: MultisigSignRequest): CosignDispatchResult => {
                const chainId =
                    chainIdOfMultisigSignRequest(signRequest, accounts) ??
                    fallbackChainId
                if (!ACTIONABLE_SIGN_REQUEST_STATUSES.has(signRequest.status)) {
                    return { kind: 'needsSheet', chainId }
                }
                const { localKey, hardware } = splitLocalUnsignedSigners(
                    getLocalUnsignedSigners(signRequest, accounts, chainId),
                    chainId,
                )
                const { participantAddresses, threshold } =
                    signRequest.multisigAccount
                const signedCount = getSignedResponseCount(signRequest)
                if (
                    localKey.length === 0 ||
                    hardware.size > 0 ||
                    signedCount >= threshold
                ) {
                    return { kind: 'needsSheet', chainId }
                }

                const scope = getSelectedScope(chainId)
                const toDispatch = selectCosignDispatchAddresses({
                    localKeySigners: localKey,
                    inFlightAddresses: getInFlightCosignAddresses(
                        pendingRef.current,
                        signRequest.id,
                    ),
                    participantAddresses,
                    threshold,
                    signedCount,
                    chainId,
                })
                const requestIds: string[] = []
                let hasInvalidCosign = false
                for (const address of toDispatch) {
                    try {
                        const request = buildMultisigCosignRequest({
                            signRequest,
                            signerAddress: address,
                            scope,
                            localAccounts: accounts,
                        })
                        addSignRequest(request)
                        requestIds.push(request.id)
                    } catch (error) {
                        // A cosign request that fails validation must never be
                        // signed; skip it without crashing the caller.
                        hasInvalidCosign = true
                        logger.error(
                            'Skipping invalid multisig cosign request',
                            {
                                error,
                            },
                        )
                        errorToast(
                            t(
                                'multisig.pending_signatures.cosign_rejected_title',
                            ),
                            t(
                                'multisig.pending_signatures.cosign_rejected_body',
                            ),
                        )
                    }
                }
                // Partly dispatched still counts as refused: the request as a
                // whole can't be signed from here.
                return hasInvalidCosign
                    ? { kind: 'notActionable' }
                    : { kind: 'dispatched', requestIds }
            },
            [accounts, fallbackChainId, addSignRequest, errorToast, t],
        )
    }
