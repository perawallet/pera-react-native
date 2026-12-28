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
import type {
    ChainActionData,
    ChainPaymentData,
} from '@perawallet/wallet-core-chain-contract'
import type { PeraLinkFields } from '@perawallet/wallet-core-deeplinks'
import type { Optional } from '@perawallet/wallet-core-shared'
import { DIGITS } from './arc90'

/**
 * A link with no explicit type is read off the participation keys, because a
 * bare `type=keyreg` is the de-registration. A *partial* key set resolves to
 * `online`, never `offline`: the user scanned a go-online QR, and quietly
 * building a de-registration would drop their node out of consensus. The
 * handler rejects the incomplete set instead.
 */
export const inferKeyregType = (
    keys: readonly Optional<string>[],
): 'online' | 'offline' => (keys.some(Boolean) ? 'online' : 'offline')

export const toAlgorandPeraLinkAction = (
    sender: string,
    fields: PeraLinkFields,
): Optional<ChainActionData> => {
    const {
        type,
        votekey: voteKey,
        selkey: selectionKey,
        sprfkey: stateProofKey,
        votefst: voteFirst,
        votelst: voteLast,
        votekd: voteKeyDilution,
        fee,
        note,
        xnote,
    } = fields
    if (fee && !DIGITS.test(fee)) return undefined

    return {
        family: 'algorand',
        action: 'keyreg',
        sender,
        // Pera's own links may state the intent outright.
        keyregType:
            type === 'online' || type === 'offline'
                ? type
                : inferKeyregType([
                      voteKey,
                      selectionKey,
                      stateProofKey,
                      voteFirst,
                      voteLast,
                      voteKeyDilution,
                  ]),
        voteKey,
        selectionKey,
        stateProofKey,
        voteFirst,
        voteLast,
        voteKeyDilution,
        fee: fee ? new Decimal(fee) : undefined,
        note,
        xnote,
    }
}

export const toAlgorandPeraLinkPaymentData = ({
    xnote,
}: PeraLinkFields): Optional<ChainPaymentData> =>
    xnote ? { family: 'algorand', xnote } : undefined
