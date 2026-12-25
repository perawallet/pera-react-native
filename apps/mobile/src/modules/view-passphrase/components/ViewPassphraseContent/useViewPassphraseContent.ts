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
import { MissingEntropyError, zeroBytes } from '@perawallet/wallet-core-kms'
import { logger, toError, type Nullable } from '@perawallet/wallet-core-shared'
import { useMnemonicForAddress, usePassphraseAccount } from '@modules/backup'

export type UseViewPassphraseContentParams = {
    address: string
    accountId?: string
}

export type UseViewPassphraseContentResult = {
    wordIndices: Nullable<Uint16Array>
    isLoading: boolean
    error: Nullable<Error>
    /** The passphrase can't be read on this device and can be restored by typing it. */
    isEntropyMissing: boolean
}

export const useViewPassphraseContent = ({
    address,
    accountId,
}: UseViewPassphraseContentParams): UseViewPassphraseContentResult => {
    const account = usePassphraseAccount(address, accountId)
    const { executeWithMnemonic } = useMnemonicForAddress(address, account)
    // React runs no `setState` updater for a component being unmounted, so the
    // cleanup reaches the buffer through a ref.
    const bufferRef = useRef<Nullable<Uint16Array>>(null)
    const [indices, setIndices] = useState<Nullable<Uint16Array>>(null)
    const [isLoading, setIsLoading] = useState(false)
    const [error, setError] = useState<Nullable<Error>>(null)

    // Zero the retained index buffer before dropping it so the phrase doesn't
    // linger in memory waiting on GC.
    const clearIndices = useCallback(() => {
        zeroBytes(bufferRef.current)
        bufferRef.current = null
        setIndices(null)
    }, [])

    useEffect(() => {
        let cancelled = false
        setIsLoading(true)
        setError(null)
        executeWithMnemonic(src => {
            // Retain a zeroable copy; words are derived at render, never stored.
            if (cancelled) return
            const retained = src.slice()
            bufferRef.current = retained
            setIndices(retained)
        })
            .catch(err => {
                logger.error('ViewPassphrase: failed to retrieve mnemonic', {
                    error: toError(err).message,
                    stack: err instanceof Error ? err.stack : undefined,
                })
                clearIndices()
                if (!cancelled) setError(err as Error)
            })
            .finally(() => {
                if (!cancelled) setIsLoading(false)
            })
        return () => {
            cancelled = true
            clearIndices()
        }
    }, [executeWithMnemonic, clearIndices])

    // The component resolves each word from the index buffer at render (see
    // mnemonicIndexToWord); the full phrase is never held as a string array here.
    return {
        wordIndices: indices,
        isLoading,
        error,
        isEntropyMissing: error instanceof MissingEntropyError,
    }
}
