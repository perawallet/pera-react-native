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

import { useCallback, useRef, useState } from 'react'
import * as Clipboard from 'expo-clipboard'
import { useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { readScannedAddress } from '@perawallet/wallet-core-deeplinks'
import {
    logger,
    toError,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import type { SendStackParamList } from '@navigation/types'
import {
    useRecipientPoisoningGate,
    type PoisoningReview,
} from '../../hooks/useRecipientPoisoningGate'
import { useSendScope } from '../../hooks/useSendScope'
import { useSendStore } from '../../hooks/useSendStore'
import {
    validateRecipient,
    type RecipientError,
} from '../../utils/validateRecipient'

/** A scanned code that holds no address on the send's chain. */
export type ScanError =
    | { kind: 'none' }
    | { kind: 'other-chain'; chainId: ChainId }

export type UseRecipientScreenResult = {
    chainId: Optional<ChainId>
    input: string
    setInput: (text: string) => void
    error: Nullable<RecipientError>
    scanError: Nullable<ScanError>
    paste: () => Promise<void>
    isScannerOpen: boolean
    openScanner: () => void
    closeScanner: () => void
    handleScanned: (payload: string) => void
    next: () => Promise<void>
    /** True while the recipient is screened for address poisoning. */
    isScreening: boolean
    poisoningReview: Nullable<PoisoningReview>
    decidePoisoning: (isContinue: boolean) => void
    goBack: () => void
}

export const useRecipientScreen = (): UseRecipientScreenResult => {
    const navigation =
        useNavigation<NativeStackNavigationProp<SendStackParamList>>()
    const { asset, senderAddress } = useSendScope()
    const setRecipient = useSendStore(state => state.setRecipient)
    const { screenRecipient, isScreeningRecipient, review, decide } =
        useRecipientPoisoningGate()
    const [input, setText] = useState(
        () => useSendStore.getState().recipient ?? '',
    )
    const [error, setError] = useState<Nullable<RecipientError>>(null)
    const [scanError, setScanError] = useState<Nullable<ScanError>>(null)
    const [isScannerOpen, setIsScannerOpen] = useState(false)
    // A second Continue while the first awaits the warning would screen the
    // same address twice and stack another warning.
    const isScreeningRef = useRef(false)

    const validate = useCallback(
        (text: string) =>
            asset
                ? validateRecipient(asset.chainId, text, senderAddress ?? '')
                : ({ error: 'invalid' } as const),
        [asset, senderAddress],
    )

    const setInput = useCallback((text: string) => {
        setText(text)
        setError(null)
        setScanError(null)
    }, [])

    const paste = useCallback(async () => {
        try {
            setInput(await Clipboard.getStringAsync())
        } catch (error) {
            // Never the clipboard itself: it can hold a recovery phrase.
            logger.warn('Recipient: failed to read the clipboard', {
                error: toError(error).message,
            })
        }
    }, [setInput])

    // Only the address is taken from a payment link; its amount or asset never
    // reach the send. A code with no address on this chain never reaches state
    // or the screen: it can be a recovery-phrase backup.
    const handleScanned = useCallback(
        (payload: string) => {
            setIsScannerOpen(false)
            if (!asset) return
            const scanned = readScannedAddress(payload, [asset.chainId])
            if (scanned.status !== 'found') {
                setScanError(
                    scanned.status === 'other-chain'
                        ? { kind: 'other-chain', chainId: scanned.chainId }
                        : { kind: 'none' },
                )
                return
            }
            setInput(scanned.address)
            const result = validate(scanned.address)
            if ('error' in result) setError(result.error)
        },
        [asset, validate, setInput],
    )

    const openScanner = useCallback(() => setIsScannerOpen(true), [])
    const closeScanner = useCallback(() => setIsScannerOpen(false), [])

    const next = useCallback(async () => {
        const result = validate(input)
        if ('error' in result) {
            setError(result.error)
            return
        }
        if (isScreeningRef.current) return
        // Before any route, so every kind of send gets the same warning.
        isScreeningRef.current = true
        let isApproved: boolean
        try {
            isApproved = await screenRecipient(result.address)
        } finally {
            isScreeningRef.current = false
        }
        if (!isApproved) return
        setRecipient(result.address)
        navigation.navigate('Amount')
    }, [validate, input, screenRecipient, setRecipient, navigation])

    return {
        chainId: asset?.chainId,
        input,
        setInput,
        error,
        scanError,
        paste,
        isScannerOpen,
        openScanner,
        closeScanner,
        handleScanned,
        next,
        isScreening: isScreeningRecipient,
        poisoningReview: review,
        decidePoisoning: decide,
        goBack: navigation.goBack,
    }
}
