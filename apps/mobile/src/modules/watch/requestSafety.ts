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

import { canSignWith, chainAccountOf } from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { getChainDescriptor } from '@perawallet/wallet-core-chain-shared'
import type { SignRequest } from '@perawallet/wallet-core-signing'
import {
    assessSiteSafety,
    findPhishingListedAddresses,
} from '@perawallet/wallet-core-site-safety'
import {
    assessAddressPoisoning,
    assessRequestAddress,
} from '@perawallet/wallet-core-transactions'
import { signRequestSiteSafetyParams } from '@modules/site-safety'
import type { SummaryContext } from './summarize'

/**
 * The phone's review warns about, or blocks, a scam-listed or look-alike site or
 * recipient. The watch has no room for those warnings, so a request that would
 * raise one is left for the phone. Throws when the scam list can't be read.
 */
export const isRecipientClear = async (
    recipient: string,
    { accounts, contacts }: Pick<SummaryContext, 'accounts' | 'contacts'>,
    scope: ChainScope,
): Promise<boolean> => {
    const { chainId } = scope
    const listed = await findPhishingListedAddresses([recipient])

    const own = accounts.flatMap(account => {
        const address = chainAccountOf(account, chainId)?.address
        return address
            ? [{ address, canSign: canSignWith(account, accounts, chainId) }]
            : []
    })
    const { family } = getChainDescriptor(chainId)
    const contactAddresses = contacts.flatMap(
        contact => contact.addresses[family] ?? [],
    )

    const assessment = assessRequestAddress({
        address: recipient,
        chainId,
        knownAddresses: [
            ...own.map(({ address }) => ({
                address,
                source: 'own-account' as const,
            })),
            ...contactAddresses.map(address => ({
                address,
                source: 'contact' as const,
            })),
        ],
        isListed: listed.length > 0,
    })
    if (assessment.kind !== 'clear') return false

    // Adds the payees in the history already on the phone.
    const poisoning = await assessAddressPoisoning({
        recipient,
        scope,
        ownAddresses: own.map(({ address }) => address),
        senders: own.flatMap(({ address, canSign }) =>
            canSign ? [address] : [],
        ),
        contactAddresses,
    })
    return poisoning === null
}

export const isSiteClear = async (request: SignRequest): Promise<boolean> =>
    (await assessSiteSafety(signRequestSiteSafetyParams(request))).kind ===
    'clear'
