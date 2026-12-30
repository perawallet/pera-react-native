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

import type { Optional } from '@perawallet/wallet-core-shared'
import {
    TransportError,
    type AddSignaturesFn,
    type CreateDraftSignRequestFn,
    type CreateMultisigStrategyOptions,
    type DataTransport,
    type DraftProposeContext,
    type GetDeviceIdFn,
    type GetMsigMetadataFn,
    type PlannerChainAdapter,
    type SigningResult,
    type SigningStrategy,
} from '@perawallet/wallet-core-signing'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { assertFixtureScope, FIXTURE_CHAIN_ID } from '../chain'
import type { Complete } from '../complete'

const draftContexts = new Map<string, DraftProposeContext>()

export const mergeSigningResults = (
    results: SigningResult[],
): SigningResult => ({
    signedData: {
        type: 'transactions',
        signed: results.flatMap(({ signedData }) =>
            signedData.type === 'transactions' ? signedData.signed : [],
        ),
    },
    signers: results.flatMap(({ signers }) => signers),
})

export const createMultisigStrategy = ({
    getLocalParticipants,
    getStrategyForParticipant,
    getAllAccounts,
}: CreateMultisigStrategyOptions): Complete<SigningStrategy> => ({
    canSign: account => account.custody.kind === 'multisig',
    sign: async (group, account, callbacks) => {
        const participants = getLocalParticipants(account, getAllAccounts())
        const results = await Promise.all(
            participants.map(participant =>
                getStrategyForParticipant(participant).sign(
                    group,
                    participant,
                    callbacks,
                ),
            ),
        )
        return mergeSigningResults(results)
    },
})

export const createMultisigProposeTransport = (
    proposeSignRequest: Parameters<
        PlannerChainAdapter['createMultisigProposeTransport']
    >[0],
    capturedScope: ChainScope,
    _getMsigMetadata: GetMsigMetadataFn,
    _getDeviceId: GetDeviceIdFn,
    createDraftSignRequest?: CreateDraftSignRequestFn,
): Complete<DataTransport> => ({
    send: async ({ signedData, signers }, source, multisigAddress) => {
        assertFixtureScope(capturedScope)
        if (!multisigAddress) {
            throw new TransportError('a proposal names its joint account')
        }
        if (
            signers.length === 0 &&
            createDraftSignRequest &&
            signedData.type === 'transactions'
        ) {
            const draftId = createDraftSignRequest({
                multisigAddress,
                signedTransactions: signedData.signed,
                proposeType: 'async',
                source,
            })
            draftContexts.set(draftId, { source })
            return {
                type: 'proposed',
                signRequestId: draftId,
                status: 'pending',
                sourceType: source.type,
            }
        }
        const { signRequestId, status } = await proposeSignRequest({
            multisigAddress,
            signedData,
            signers,
            type: 'async',
        })
        return {
            type: 'proposed',
            signRequestId,
            status,
            sourceType: source.type,
        }
    },
})

export const createMultisigCosignTransport = (
    addSignatures: AddSignaturesFn,
    capturedScope: ChainScope,
): Complete<DataTransport> => ({
    send: async ({ signers }, { signRequestId }) => {
        assertFixtureScope(capturedScope)
        if (!signRequestId) {
            throw new TransportError(
                `a ${FIXTURE_CHAIN_ID} cosignature names its sign request`,
            )
        }
        const added = await addSignatures({ signRequestId, signers })
        return {
            type: 'signatures-added',
            signRequestId: added.resolvedSignRequestId ?? signRequestId,
            status: added.status,
        }
    },
})

export const takeDraftProposeContext = (
    draftLocalId: string,
): Optional<DraftProposeContext> => {
    const context = draftContexts.get(draftLocalId)
    draftContexts.delete(draftLocalId)
    return context
}
