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
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    nameServiceOf,
    verifyNameAddress,
} from '@perawallet/wallet-core-names'
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'
import { bottomSheetNotifier } from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import { useToast } from '@hooks/useToast'
import { nameRefusalCopy, type NameRefusalCopy } from '@utils/nameServiceCopy'

type UseNameVerificationResult = {
    /** True only when the chain vouches for the pair and no newer call, cancel
     *  or network change came in between. A refusal is toasted here. */
    verifyName: (name: string, address: string) => Promise<boolean>
    isVerifyingName: boolean
    cancelNameVerification: () => void
}

/**
 * Checks a backend-asserted name → address pair on `scope`'s chain before the
 * address is used. No verdict is kept.
 */
export const useNameVerification = (
    scope: Optional<ChainScope>,
    options?: { expiredCopy?: NameRefusalCopy },
): UseNameVerificationResult => {
    const { t } = useLanguage()
    const { errorToast } = useToast()
    // Through a ref so `verifyName` only changes with the scope, and an effect
    // can depend on it.
    const copyRef = useRef({ t, errorToast, expiredCopy: options?.expiredCopy })
    copyRef.current = { t, errorToast, expiredCopy: options?.expiredCopy }

    const [isVerifyingName, setIsVerifyingName] = useState(false)
    const verificationRef = useRef<Nullable<AbortController>>(null)
    const cancelNameVerification = useCallback(() => {
        verificationRef.current?.abort()
        verificationRef.current = null
        setIsVerifyingName(false)
    }, [])

    const chainId = scope?.chainId
    const networkId = scope?.networkId
    useEffect(
        () => cancelNameVerification,
        [cancelNameVerification, chainId, networkId],
    )

    const verifyName = useCallback(
        async (name: string, address: string) => {
            if (!chainId || !networkId) return false
            const verifyScope = { chainId, networkId } as ChainScope
            verificationRef.current?.abort()
            const controller = new AbortController()
            verificationRef.current = controller
            setIsVerifyingName(true)
            try {
                const verification = await verifyNameAddress({
                    name,
                    address,
                    scope: verifyScope,
                    signal: controller.signal,
                })
                if (controller.signal.aborted) return false
                if (verification === 'verified') return true
                const { t, errorToast, expiredCopy } = copyRef.current
                const { titleKey, bodyKey } = nameRefusalCopy(
                    nameServiceOf(verifyScope),
                    verification,
                    expiredCopy,
                )
                errorToast(t(titleKey, { name }), t(bodyKey, { name }), {
                    notifier: bottomSheetNotifier.current ?? undefined,
                })
                return false
            } catch (error) {
                if (controller.signal.aborted) return false
                throw error
            } finally {
                if (!controller.signal.aborted) setIsVerifyingName(false)
            }
        },
        [chainId, networkId],
    )

    return { verifyName, isVerifyingName, cancelNameVerification }
}
