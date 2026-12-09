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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as Clipboard from 'expo-clipboard'
import {
    addressOn,
    chainAccountOf,
    useSelectedAccount,
} from '@perawallet/wallet-core-accounts'
import {
    addressCodecs,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import { logger, toError, type Optional } from '@perawallet/wallet-core-shared'
import { useBrand } from '../../../brand'

const COPIED_RESET_MS = 2000

export type UseReceiveResult = {
    /** The brand's chains the account has an address on, in brand order. */
    chainIds: ChainId[]
    /** Undefined only when the account has no brand chain. */
    chainId: Optional<ChainId>
    setChainId: (id: ChainId) => void
    /**
     * The chain's canonical address, and exactly what the QR encodes; '' when
     * there is none. Bare, not a payment URI: exchanges and other wallets
     * reject `ethereum:…@chainId` and `algorand://…` in an address field.
     */
    address: string
    copy: () => Promise<void>
    hasCopied: boolean
}

export const useReceive = (initialChainId?: ChainId): UseReceiveResult => {
    const account = useSelectedAccount()
    const brand = useBrand()
    const [picked, setChainId] = useState<Optional<ChainId>>(initialChainId)
    const [hasCopied, setHasCopied] = useState(false)
    const resetTimer =
        useRef<Optional<ReturnType<typeof setTimeout>>>(undefined)

    const chainIds = useMemo(
        () =>
            account
                ? brand.chains.filter(id => chainAccountOf(account, id))
                : [],
        [account, brand.chains],
    )
    const chainId = picked && chainIds.includes(picked) ? picked : chainIds[0]
    const scope = useSelectedScope(chainId)

    const address = useMemo(() => {
        if (!account || !chainId || !addressCodecs.has(chainId)) return ''
        const codec = addressCodecs.get(chainId)
        const raw = addressOn(account, scope)
        // normalize is only defined for input that passes isValid.
        return raw && codec.isValid(raw, scope.networkId)
            ? codec.normalize(raw)
            : ''
    }, [account, chainId, scope])

    useEffect(() => () => clearTimeout(resetTimer.current), [])

    const copy = useCallback(async () => {
        if (!address) return
        try {
            await Clipboard.setStringAsync(address)
        } catch (error) {
            logger.warn('Receive: failed to copy the address', {
                error: toError(error).message,
            })
            return
        }
        setHasCopied(true)
        clearTimeout(resetTimer.current)
        resetTimer.current = setTimeout(
            () => setHasCopied(false),
            COPIED_RESET_MS,
        )
    }, [address])

    return { chainIds, chainId, setChainId, address, copy, hasCopied }
}
