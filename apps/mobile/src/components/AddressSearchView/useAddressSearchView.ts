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

import { useCallback, useMemo, useState } from 'react'
import {
    addressCodecs,
    addressMatchIndex,
    type ChainFamily,
    type ChainScope,
    i18nKey,
    type I18nKey,
} from '@perawallet/wallet-core-chain-contract'
import {
    getChainDescriptor,
    useChainCapability,
} from '@perawallet/wallet-core-chain-shared'
import {
    addressFamilyOf,
    addressShapeOf,
    useContacts,
    type Contact,
} from '@perawallet/wallet-core-contacts'
import {
    addressOn,
    findAddressHolder,
    useAccountValueTotalsQuery,
    useAllAccounts,
    useSortedAccounts,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    nameServiceOf,
    useNameSearchQuery,
    type NameSearchResult,
} from '@perawallet/wallet-core-names'
import {
    useDebouncedValue,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { SEARCH_DEBOUNCE_TIME } from '@constants/ui'
import { useClipboard } from '@hooks/useClipboard'
import { useChainNameWhenMultiChain } from '@hooks/useChainNameWhenMultiChain'
import { useLanguage } from '@hooks/useLanguage'
import { NAME_SERVICE_COPY } from '@utils/nameServiceCopy'
import { chainFamilyDisplay, chainUiFor } from '@modules/chain-ui'
import { useFocusEffect } from '@react-navigation/native'

export type AddressSearchItem =
    | { type: 'section_header'; title: I18nKey; key: string }
    | { type: 'account'; account: WalletAccount; key: string }
    /** `address` is the contact's entry in the searched family. */
    | { type: 'contact'; contact: Contact; address: string; key: string }
    | { type: 'name'; result: NameSearchResult; key: string }
    | { type: 'address'; address: string; key: string }
    | { type: 'paste'; address: string; key: string }

export type AddressSearchNotice = {
    titleKey: I18nKey
    params: Record<string, string>
}

/** A family's copy for an address entered where another family's is expected. */
export type WrongNetworkAddressCopy = {
    /** Names this family, for its address entered elsewhere. */
    titleKey: I18nKey
    /** For a field that takes this family's addresses. */
    bodyKey: I18nKey
    /** As `bodyKey`, while sending the `{{asset}}`; `{{family}}` is the address's. */
    sendBodyKey: I18nKey
    /** As `sendBodyKey`, naming the `{{network}}` of an asset found on several. */
    sendOnNetworkBodyKey: I18nKey
}

type UseAddressSearchViewProps = {
    /**
     * The chain the address is entered for: only its addresses validate, only
     * accounts on it and contacts holding an address in its family are offered.
     */
    scope: ChainScope
    excludeAddress?: string
    /** Only accounts passing this predicate are offered. */
    accountFilter?: (account: WalletAccount) => boolean
    searchPlaceholderKey?: I18nKey
    showAllContactsWhenEmpty?: boolean
    /**
     * Offer the clipboard's address as the first row. Opt-in because reading the
     * clipboard makes iOS show its "pasted from" notice, so only the flows that
     * want the affordance pay for it — mirrors native Android, where
     * `willCopiedItemBeHandled` is the send-receiver screen only.
     */
    showClipboardPaste?: boolean
    /**
     * The asset being sent, such as its unit name. Set, the wrong-network
     * message speaks of sending it; unset, it stays neutral.
     */
    sendingAssetLabel?: string
    /** The sent asset exists on other chains too, so the message names this one. */
    isSendingMultiChainAsset?: boolean
}

type UseAddressSearchViewResult = {
    value: string
    setValue: (text: string) => void
    matchingItems: AddressSearchItem[]
    hasResults: boolean
    isNameSearchLoading: boolean
    /** Set when `value` is a valid address of a family other than the scope's. */
    mismatchedFamily: Optional<ChainFamily>
    /**
     * Replaces the generic search miss when there are no rows: the address is
     * on the wrong network, is a malformed address, or is a name that didn't
     * resolve. Unset for a plain search miss.
     */
    emptyStateMessage: Optional<{ title: string; body: string }>
    /**
     * Pinned under the search field when a near-full-length address is invalid
     * yet rows still match it, so a broken paste isn't hidden behind them.
     */
    searchNotice: Optional<AddressSearchNotice>
    /** Search copy from the picker override or the chain family's name service. */
    searchPlaceholder: string
    /** Set when rows should name the scope's chain; see {@link useChainNameWhenMultiChain}. */
    chainBadgeName: Optional<string>
}

export const useAddressSearchView = ({
    scope,
    excludeAddress,
    accountFilter,
    searchPlaceholderKey,
    showAllContactsWhenEmpty = false,
    showClipboardPaste = false,
    sendingAssetLabel,
    isSendingMultiChainAsset = false,
}: UseAddressSearchViewProps): UseAddressSearchViewResult => {
    const { t } = useLanguage()
    const [value, setValue] = useState('')
    const [clipboardAddress, setClipboardAddress] =
        useState<Nullable<string>>(null)
    const { findContacts } = useContacts()
    const { readText } = useClipboard()
    const allAccounts = useAllAccounts()
    const { family: chainFamily, displayName: networkName } =
        getChainDescriptor(scope.chainId)
    const isNameServiceEnabled = useChainCapability(
        scope.chainId,
        'nameService',
    )
    const chainBadgeName = useChainNameWhenMultiChain(scope.chainId)
    const searchPlaceholder = t(
        searchPlaceholderKey ??
            chainUiFor(chainFamily).addressSearchPlaceholder ??
            i18nKey('address_entry.search_placeholder_neutral'),
    )
    const { accountValueTotals } = useAccountValueTotalsQuery(
        allAccounts,
        scope,
    )
    // The switcher and the sort sheet render the user's chosen account order,
    // so the picker has to sort too — otherwise the same accounts read in a
    // different order here than everywhere else in the app.
    const { sortedAccounts: accounts } = useSortedAccounts(
        allAccounts,
        accountValueTotals,
        scope.chainId,
    )

    const addressIsValid = useMemo(
        () => addressCodecs.get(scope.chainId).isValid(value),
        [scope.chainId, value],
    )

    // Without this, another family's address falls through to name matching
    // and reads as a search miss rather than as the wrong network.
    const mismatchedFamily = useMemo(() => {
        if (addressIsValid) return undefined
        const family = addressFamilyOf(value)?.family
        return family && family !== chainFamily ? family : undefined
    }, [addressIsValid, value, chainFamily])
    const isAddress = addressIsValid || !!mismatchedFamily

    const wrongNetworkMessage = useMemo(() => {
        if (!mismatchedFamily) return undefined
        const addressCopy = chainUiFor(mismatchedFamily).wrongNetworkAddress
        const expectedCopy = chainUiFor(chainFamily).wrongNetworkAddress
        if (!addressCopy || !expectedCopy) return undefined
        const title = t(addressCopy.titleKey)
        if (!sendingAssetLabel) return { title, body: t(expectedCopy.bodyKey) }
        return {
            title,
            body: t(
                isSendingMultiChainAsset
                    ? expectedCopy.sendOnNetworkBodyKey
                    : expectedCopy.sendBodyKey,
                {
                    asset: sendingAssetLabel,
                    network: networkName,
                    family: chainFamilyDisplay(mismatchedFamily, t).label,
                },
            ),
        }
    }, [
        mismatchedFamily,
        chainFamily,
        sendingAssetLabel,
        isSendingMultiChainAsset,
        networkName,
        t,
    ])

    // Without this, a mistyped or cut-off address reads as a search miss.
    const malformedShape = useMemo(
        () => (isAddress || !value ? 'none' : addressShapeOf(value)),
        [isAddress, value],
    )
    const isMalformedAddress = malformedShape !== 'none'

    // Re-read on focus rather than once on mount: the user leaves to copy an
    // address and comes back, which is the whole point of the affordance. Mirrors
    // the native `onResume` re-read.
    useFocusEffect(
        useCallback(() => {
            if (!showClipboardPaste) return
            let isActive = true
            void readText().then(text => {
                if (!isActive) return
                setClipboardAddress(
                    addressCodecs.get(scope.chainId).isValid(text)
                        ? text
                        : null,
                )
            })
            return () => {
                isActive = false
            }
        }, [showClipboardPaste, readText, scope.chainId]),
    )

    const debouncedValue = useDebouncedValue(value, SEARCH_DEBOUNCE_TIME)
    const shouldSearchNames = debouncedValue.includes('.') && !addressIsValid
    const {
        data: nameData,
        isLoading: isNameSearchLoading,
        isSuccess: isNameSearchSuccess,
    } = useNameSearchQuery(scope, debouncedValue, {
        enabled: shouldSearchNames,
    })
    const nameResults = useMemo(() => nameData ?? [], [nameData])
    // Only a completed lookup can say a name has no match: loading, failed
    // and paused-offline lookups all report no data too.
    const isNameMiss =
        isNameServiceEnabled &&
        shouldSearchNames &&
        debouncedValue === value &&
        isNameSearchSuccess &&
        nameResults.length === 0

    const matchingAccounts = useMemo(
        () =>
            isAddress
                ? []
                : accounts.filter(a => {
                      const address = addressOn(a, scope)
                      return (
                          !!address &&
                          address !== excludeAddress &&
                          (!accountFilter || accountFilter(a)) &&
                          (!value?.length ||
                              addressMatchIndex(
                                  scope.chainId,
                                  address,
                                  value,
                              ) !== -1 ||
                              a.name
                                  ?.toLowerCase()
                                  .includes(value.toLowerCase()))
                      )
                  }),
        [value, accounts, excludeAddress, accountFilter, isAddress, scope],
    )

    const matchingContacts = useMemo(() => {
        if (isAddress) return []
        if (!value.length && !showAllContactsWhenEmpty) return []
        // A contact must not appear under "Contacts" if its address is:
        // - any wallet account (so an account saved as a contact only shows under "My Accounts")
        // - the explicitly-excluded address (e.g. the FROM account in a send flow)
        const excludedAddresses = new Set(
            accounts.flatMap(a => addressOn(a, scope) ?? []),
        )
        if (excludeAddress) excludedAddresses.add(excludeAddress)
        const matches = findContacts({
            keyword: value,
            family: chainFamily,
        }).flatMap(contact => {
            const address = contact.addresses[chainFamily]
            return address && !excludedAddresses.has(address)
                ? [{ contact, address }]
                : []
        })
        return matches.sort((a, b) =>
            a.contact.name.localeCompare(b.contact.name),
        )
    }, [
        value,
        findContacts,
        chainFamily,
        isAddress,
        showAllContactsWhenEmpty,
        accounts,
        excludeAddress,
        scope,
    ])

    const matchingItems = useMemo(() => {
        // Even the paste row would hide the mismatch message behind a list.
        if (mismatchedFamily) return []

        const items: AddressSearchItem[] = []

        // First row, and deliberately not gated on the query or deduped against
        // the user's own accounts — matches native.
        if (clipboardAddress) {
            items.push({
                type: 'paste',
                address: clipboardAddress,
                key: `paste-${clipboardAddress}`,
            })
        }

        if (addressIsValid) {
            const ownAccount = findAddressHolder(accounts, scope, value)
            items.push({
                type: 'section_header',
                title: i18nKey('address_entry.address'),
                key: 'header-address',
            })
            if (ownAccount) {
                items.push({
                    type: 'account',
                    account: ownAccount,
                    key: `address-${value}-${items.length}`,
                })
            } else {
                items.push({
                    type: 'address',
                    address: value,
                    key: `address-${value}-${items.length}`,
                })
            }
        }

        if (nameResults.length > 0) {
            items.push({
                type: 'section_header',
                title: NAME_SERVICE_COPY[nameServiceOf(scope)].resultsTitleKey,
                key: 'header-names',
            })
            for (const result of nameResults) {
                items.push({
                    type: 'name',
                    result,
                    key: `name-${result.name}-${items.length}`,
                })
            }
        }

        if (matchingAccounts.length > 0) {
            items.push({
                type: 'section_header',
                title: i18nKey('address_entry.my_accounts'),
                key: 'header-accounts',
            })
            for (const a of matchingAccounts) {
                items.push({
                    type: 'account',
                    account: a,
                    key: `account-${addressOn(a, scope)}-${items.length}`,
                })
            }
        }

        if (matchingContacts.length > 0) {
            items.push({
                type: 'section_header',
                title: i18nKey('address_entry.contacts'),
                key: 'header-contacts',
            })
            for (const { contact, address } of matchingContacts) {
                items.push({
                    type: 'contact',
                    contact,
                    address,
                    key: `contact-${address}-${items.length}`,
                })
            }
        }

        return items
    }, [
        addressIsValid,
        value,
        accounts,
        matchingAccounts,
        matchingContacts,
        nameResults,
        clipboardAddress,
        scope,
        mismatchedFamily,
    ])

    const hasResults = matchingItems.length > 0

    // A row holding another spelling of the input (an EIP-55 checksum slip) is
    // the same address, so it needs no warning.
    const searchNotice = useMemo(() => {
        if (malformedShape !== 'complete' || !hasResults) return undefined
        const codec = addressCodecs.get(scope.chainId)
        const typed = codec.normalize(value)
        const holdsTypedAddress = matchingItems.some(item => {
            if (item.type === 'contact')
                return codec.normalize(item.address) === typed
            if (item.type === 'account') {
                const held = addressOn(item.account, scope)
                return held !== undefined && codec.normalize(held) === typed
            }
            return false
        })
        if (holdsTypedAddress) return undefined
        return {
            titleKey: i18nKey('address_entry.invalid_address.body'),
            params: { network: networkName },
        }
    }, [malformedShape, hasResults, matchingItems, value, scope, networkName])

    const emptyStateMessage = useMemo(() => {
        if (wrongNetworkMessage) return wrongNetworkMessage
        if (isMalformedAddress) {
            return {
                title: t('address_entry.invalid_address.title'),
                body: t('address_entry.invalid_address.body', {
                    network: networkName,
                }),
            }
        }
        if (isNameMiss) {
            return {
                title: t('address_entry.name_not_found.title'),
                body: t('address_entry.name_not_found.body', {
                    name: value,
                    network: networkName,
                }),
            }
        }
        return undefined
    }, [
        wrongNetworkMessage,
        isMalformedAddress,
        isNameMiss,
        networkName,
        value,
        t,
    ])

    return {
        value,
        setValue,
        matchingItems,
        hasResults,
        isNameSearchLoading,
        mismatchedFamily,
        emptyStateMessage,
        searchNotice,
        searchPlaceholder,
        chainBadgeName,
    }
}
