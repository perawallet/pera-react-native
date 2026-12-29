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
import {
    accountChainOptions,
    eligibleChains,
    hdIndexOf,
    hdPathOn,
} from '@perawallet/wallet-core-accounts'
import type {
    ChainFamily,
    ChainId,
    I18nKey,
} from '@perawallet/wallet-core-chain-contract'
import { chainDisplayNameOf } from '@perawallet/wallet-core-chain-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { chainUiFor } from '@modules/chain-ui'
import { displayChainOption } from '@utils/chainOptionDisplay'
import { usePassphraseAccount } from './usePassphraseAccount'

export type PassphraseLinkedAddress = {
    chainId: ChainId
    displayName: string
    /** Truncated by the chain's codec, for display only. */
    address: string
}

/** What the other-wallets explainer says about one chain family. */
export type PassphraseCompatibilityNote = {
    textKey: I18nKey
    /** The viewed account's path in the family, where the family explains one. */
    derivationPath?: { path: string; helpKey: I18nKey }
}

export type UsePassphraseReachParams = {
    /** Any address the account holds, such as the one the view-passphrase flow carries. */
    address: string
    /** The selected account when the same EVM address is held on different chains. */
    accountId?: string
    /** Length of the revealed phrase; picks a family's paragraph for that length where it has one. */
    wordCount?: number
}

export type UsePassphraseReachResult = {
    isMultiNetwork: boolean
    networkNames: string[]
    linkedAddresses: PassphraseLinkedAddress[]
    /** One other-wallets paragraph per chain family the words reach, for families that give one. */
    compatibilityNotes: PassphraseCompatibilityNote[]
}

const SINGLE_NETWORK: UsePassphraseReachResult = {
    isMultiNetwork: false,
    networkNames: [],
    linkedAddresses: [],
    compatibilityNotes: [],
}

export const usePassphraseReach = ({
    address,
    accountId,
    wordCount,
}: UsePassphraseReachParams): UsePassphraseReachResult => {
    const account = usePassphraseAccount(address, accountId)
    return useMemo(() => {
        if (!account || hdIndexOf(account) === undefined) return SINGLE_NETWORK
        // Switched-off chains stay in: a kill switch pauses Pera's use of a
        // chain, not the words' control of the funds on it.
        const seedChains = eligibleChains(account)
        if (seedChains.length < 2) return SINGLE_NETWORK

        const linkedAddresses = accountChainOptions(
            account,
            () => true,
            'family',
        )
            .filter(option => option.isEnabled)
            .map(displayChainOption)
            .flatMap(({ chainId, displayName, address: truncated }) =>
                truncated === undefined
                    ? []
                    : [{ chainId, displayName, address: truncated }],
            )

        const { chains } = getProvider()
        const chainsByFamily = new Map<ChainFamily, ChainId[]>()
        for (const chainId of seedChains) {
            const { family } = chains.get(chainId).descriptor
            const held = chainsByFamily.get(family) ?? []
            chainsByFamily.set(family, [...held, chainId])
        }
        const compatibilityNotes = [...chainsByFamily].flatMap(
            ([family, familyChains]): PassphraseCompatibilityNote[] => {
                const ui = chainUiFor(family)
                const textKey =
                    (wordCount === undefined
                        ? undefined
                        : ui.passphraseCompatibilityKeyByWordCount?.[
                              wordCount
                          ]) ?? ui.passphraseCompatibilityKey
                if (textKey === undefined) return []

                const helpKey = ui.derivationPathHelpKey
                const path = familyChains
                    .map(chainId => hdPathOn(account, chainId))
                    .find(found => found !== undefined)
                return helpKey !== undefined && path !== undefined
                    ? [{ textKey, derivationPath: { path, helpKey } }]
                    : [{ textKey }]
            },
        )

        return {
            isMultiNetwork: true,
            networkNames: seedChains.map(
                chainId => chainDisplayNameOf(chainId) ?? chainId,
            ),
            linkedAddresses,
            compatibilityNotes,
        }
    }, [account, wordCount])
}
