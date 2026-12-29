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

import { bottomSheetNotifier } from '@components/core'
import { useSendFunds, useSendScope } from '@modules/transactions/hooks'
import { addressOn, useSelectedAccount } from '@perawallet/wallet-core-accounts'
import type { I18nKey } from '@perawallet/wallet-core-chain-contract'
import {
    nameServiceOf,
    verifyNameAddress,
    type NameAddressVerification,
    type NameServiceId,
} from '@perawallet/wallet-core-names'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { useChainNameWhenMultiChain } from '@hooks/useChainNameWhenMultiChain'
import { useLanguage } from '@hooks/useLanguage'
import { useToast } from '@hooks/useToast'
import { NAME_EXPIRED_COPY, NAME_SERVICE_COPY } from '@utils/nameServiceCopy'
import { useCallback, useEffect, useState, useRef } from 'react'
import { useNavigation } from '@react-navigation/native'
import { useSendDestinationRouter } from '../useSendDestinationRouter'

const refusalKeys = (
    service: NameServiceId,
    verdict: Exclude<NameAddressVerification, 'verified'>,
): { titleKey: I18nKey; bodyKey: I18nKey } => {
    const copy = NAME_SERVICE_COPY[service]
    switch (verdict) {
        case 'mismatch': {
            return {
                titleKey: copy.mismatchTitleKey,
                bodyKey: copy.mismatchBodyKey,
            }
        }
        case 'expired': {
            return NAME_EXPIRED_COPY
        }
        case 'unavailable': {
            return {
                titleKey: copy.unavailableTitleKey,
                bodyKey: copy.unavailableBodyKey,
            }
        }
    }
}

export const useSelectDestinationScreen = () => {
    const { destination, prefilledDestination, setDestination } = useSendFunds()
    const navigation = useNavigation()
    const selectedAccount = useSelectedAccount()
    const {
        selectedAsset,
        resolveDestination,
        isResolvingDestination,
        isReady,
        isAssetUnavailable,
    } = useSendDestinationRouter()

    // A value-bearing deeplink (algorand://<address>?amount=…) prefills the
    // destination before this screen mounts (it's the initial route for a
    // pure-NFT transfer). Seed the auto-advance flag from that initial value
    // so the picker never flashes while we route through.
    const [isAutoAdvancing, setIsAutoAdvancing] = useState(() => !!destination)

    // When the destination arrived via deeplink, use it directly instead of
    // making the user re-pick a receiver. Runs once, and only once the routing
    // inputs are ready — going back from a later screen leaves `isAutoAdvancing`
    // false so the picker shows.
    useEffect(() => {
        if (!isAutoAdvancing) return
        // No prefill, or the asset can't be resolved — stop auto-advancing and
        // let the normal picker / error EmptyView render instead of spinning.
        if (!destination || isAssetUnavailable) {
            setIsAutoAdvancing(false)
            return
        }
        // Wait for the asset + balances so the opt-in routing isn't decided
        // against an empty (still-loading) balances map.
        if (!isReady) return

        setIsAutoAdvancing(false)
        void resolveDestination(destination)
    }, [
        isAutoAdvancing,
        destination,
        isReady,
        isAssetUnavailable,
        resolveDestination,
    ])

    // Going back to the amount screen drops the receiver the user picked: left
    // in the store, the next Next would route past this picker straight to the
    // review. A receiver the entry point supplied stays.
    useEffect(
        () =>
            navigation.addListener('beforeRemove', () => {
                setDestination(prefilledDestination)
            }),
        [navigation, prefilledDestination, setDestination],
    )

    // A name's address comes from Pera's backend. It only becomes the
    // destination once the chain itself vouches for it; nothing here
    // trusts the search result or a cache.
    const scope = useSendScope()
    const senderAddress = selectedAccount
        ? addressOn(selectedAccount, scope)
        : undefined
    const chainBadgeName = useChainNameWhenMultiChain(scope.chainId)
    const { errorToast } = useToast()
    const { t } = useLanguage()
    const [isVerifyingName, setIsVerifyingName] = useState(false)
    const verificationRef = useRef<Nullable<AbortController>>(null)
    useEffect(() => () => verificationRef.current?.abort(), [])

    const verifyThenResolve = useCallback(
        async (address: string, name: string) => {
            verificationRef.current?.abort()
            const controller = new AbortController()
            verificationRef.current = controller
            setIsVerifyingName(true)
            try {
                const verification = await verifyNameAddress({
                    name,
                    address,
                    scope,
                    signal: controller.signal,
                })
                if (verification === 'verified') {
                    void resolveDestination(address)
                    return
                }
                const { titleKey, bodyKey } = refusalKeys(
                    nameServiceOf(scope),
                    verification,
                )
                errorToast(t(titleKey, { name }), t(bodyKey, { name }), {
                    notifier: bottomSheetNotifier.current ?? undefined,
                })
            } catch (error) {
                if (controller.signal.aborted) return
                throw error
            } finally {
                if (!controller.signal.aborted) setIsVerifyingName(false)
            }
        },
        [scope, resolveDestination, errorToast, t],
    )

    const handleSelected = useCallback(
        (address: string, name?: string) => {
            if (name) {
                void verifyThenResolve(address, name)
                return
            }
            void resolveDestination(address)
        },
        [verifyThenResolve, resolveDestination],
    )

    return {
        selectedAsset,
        selectedAccount,
        scope,
        senderAddress,
        chainBadgeName,
        handleSelected,
        isCheckingExternalOptIn: isResolvingDestination || isVerifyingName,
        isAutoAdvancing,
    }
}
