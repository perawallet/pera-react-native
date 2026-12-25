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

import type { MultisigSignRequest } from '@perawallet/wallet-core-multisig'

/**
 * Signatures collected towards the threshold, never more than it. Counts signed
 * slots, as the threshold does: one participant can hold several.
 */
export const getSignedResponseCount = (
    signRequest: Pick<
        MultisigSignRequest,
        'multisigAccount' | 'transactionLists'
    >,
): number => {
    const responses = signRequest.transactionLists[0]?.responses ?? []
    const signed = new Set(
        responses.filter(r => r.response === 'signed').map(r => r.address),
    )
    const { participantAddresses, threshold } = signRequest.multisigAccount
    return Math.min(
        participantAddresses.filter(address => signed.has(address)).length,
        threshold,
    )
}
