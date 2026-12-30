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

import { useCallback, useEffect, useRef, useState } from 'react'
import {
    useFocusEffect,
    useRoute,
    type RouteProp,
} from '@react-navigation/native'
import { useAppNavigation } from '@hooks/useAppNavigation'
import {
    getAllAccounts,
    useAccountsStore,
    useAllAccounts,
    findAccountByAddressOn,
    preferDefaultChain,
} from '@perawallet/wallet-core-accounts'
import {
    addressCodecs,
    type ChainId,
    type I18nKey,
} from '@perawallet/wallet-core-chain-contract'
import type { Optional } from '@perawallet/wallet-core-shared'
import { useErrorToast } from '@hooks/useErrorToast'
import { useIsMounted } from '@hooks/useIsMounted'
import { useLanguage } from '@hooks/useLanguage'
import { useNameResolve } from '@hooks/useNameResolve'
import { useNameVerification } from '@hooks/useNameVerification'
import { useWatchableChainIds } from '@modules/onboarding/hooks'
import { watchAccountCopyFor } from '@modules/onboarding/utils/watchAccountCopyFor'
import type { AddAccountStackParamList } from '@modules/onboarding/routes/types'
import { accountFunnel } from '@utils/accountFunnel'
import { matchesTypedName } from '@utils/matchesTypedName'
import { NAME_EXPIRED_SAVE_COPY } from '@utils/nameServiceCopy'

type UseWatchAccountScreenResult = {
    address: string
    /** The chains an address can be watched on, for the field's scanner. */
    watchableChainIds: readonly ChainId[]
    resolvedAddress: string
    /** The resolved address in the watch chain's short form, or empty with no watch chain. */
    truncatedResolvedAddress: string
    descriptionKey: I18nKey
    invalidAddressKey: I18nKey
    isValidAddress: boolean
    isDuplicateAddress: boolean
    isNameResolved: boolean
    isNameResolving: boolean
    resolvedName: Optional<string>
    /** A name is being checked on-chain, after the user asked to watch it. */
    isVerifyingName: boolean
    /** The entered name couldn't be searched, so it can't be checked. */
    isNameLookupFailed: boolean
    handleAddressChange: (text: string) => void
    handleWatchAccount: () => void
}

export const useWatchAccountScreen = (): UseWatchAccountScreenResult => {
    const navigation = useAppNavigation()
    const route =
        useRoute<RouteProp<AddAccountStackParamList, 'WatchAccount'>>()
    const accounts = useAllAccounts()
    const importWatchAccount = useAccountsStore(
        state => state.importWatchAccount,
    )
    const { showError } = useErrorToast()
    const { t } = useLanguage()
    const isMounted = useIsMounted()
    // The import probes the address's other chains, so a second tap can land
    // before it settles.
    const isWatchingRef = useRef(false)
    const [address, setAddress] = useState(route.params?.prefillAddress ?? '')

    const watchableChainIds = useWatchableChainIds()
    const nameResolve = useNameResolve(address, watchableChainIds)
    const {
        isDirectAddress,
        isNameResolving,
        resolvedScope,
        isNameLookupFailed,
        retryNameLookup,
    } = nameResolve
    const isNameResolved = matchesTypedName(address, nameResolve)
    const resolvedName = isNameResolved ? nameResolve.resolvedName : undefined
    const resolvedAddress =
        isDirectAddress || isNameResolved ? nameResolve.resolvedAddress : ''
    const { verifyName, isVerifyingName, cancelNameVerification } =
        useNameVerification(resolvedScope, {
            expiredCopy: NAME_EXPIRED_SAVE_COPY,
        })

    // A name is watched where its record is checked. For a plain address the
    // default chain decides when several chains accept it.
    const nameChainIds = resolvedScope ? [resolvedScope.chainId] : []
    const candidateChainIds = isDirectAddress ? watchableChainIds : nameChainIds
    const watchChainId = preferDefaultChain(
        candidateChainIds.filter(chainId =>
            addressCodecs.get(chainId).isValid(resolvedAddress),
        ),
    )

    const truncatedResolvedAddress =
        watchChainId === undefined
            ? ''
            : addressCodecs.get(watchChainId).truncate(resolvedAddress)

    const { descriptionKey, invalidAddressKey } =
        watchAccountCopyFor(watchableChainIds)
    const isValidAddress = watchChainId !== undefined
    const isDuplicateAddress =
        watchChainId !== undefined &&
        !!findAccountByAddressOn(accounts, watchChainId, resolvedAddress)

    // Here, not on the info screen: links and the account menu skip that one.
    useEffect(() => accountFunnel.started('watch'), [])

    // A screen pushed over this one leaves it mounted, so the check would
    // still add the account underneath.
    useFocusEffect(
        useCallback(() => cancelNameVerification, [cancelNameVerification]),
    )

    const handleAddressChange = useCallback(
        (text: string) => {
            cancelNameVerification()
            const sanitized = text.replace(/\s/g, '')
            // The same text again changes no search key, so nothing would rerun.
            if (isNameLookupFailed && sanitized === address) {
                retryNameLookup()
            }
            setAddress(sanitized)
        },
        [cancelNameVerification, isNameLookupFailed, address, retryNameLookup],
    )

    const handleWatchAccount = useCallback(() => {
        if (
            watchChainId === undefined ||
            isDuplicateAddress ||
            isWatchingRef.current
        ) {
            return
        }
        void (async () => {
            try {
                // Nothing may be awaited for a plain address, so a second tap
                // finds the import already marked as running.
                if (
                    !isDirectAddress &&
                    !(
                        resolvedName &&
                        (await verifyName(resolvedName, resolvedAddress))
                    )
                ) {
                    return
                }
                isWatchingRef.current = true
                try {
                    const before = getAllAccounts()
                    const account = await importWatchAccount(
                        watchChainId,
                        resolvedAddress,
                        resolvedName,
                    )
                    accountFunnel.added('watch', watchChainId, before)
                    if (!isMounted()) return
                    navigation.push('NameAccount', {
                        account,
                        chainId: watchChainId,
                    })
                } finally {
                    isWatchingRef.current = false
                }
            } catch (error) {
                accountFunnel.failed('watch', error)
                if (isMounted()) showError(error, t('errors.general.title'))
            }
        })()
    }, [
        watchChainId,
        resolvedAddress,
        isDirectAddress,
        resolvedName,
        verifyName,
        isDuplicateAddress,
        importWatchAccount,
        isMounted,
        navigation,
        showError,
        t,
    ])

    return {
        address,
        watchableChainIds,
        resolvedAddress,
        truncatedResolvedAddress,
        descriptionKey,
        invalidAddressKey,
        isValidAddress,
        isDuplicateAddress,
        isNameResolved,
        isNameResolving,
        resolvedName,
        isVerifyingName,
        isNameLookupFailed,
        handleAddressChange,
        handleWatchAccount,
    }
}
