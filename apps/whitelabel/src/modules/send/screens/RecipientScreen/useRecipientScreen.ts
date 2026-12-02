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

import { useCallback, useState } from 'react'
import * as Clipboard from 'expo-clipboard'
import { useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { readScannedAddress } from '@perawallet/wallet-core-deeplinks'
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'
import type { SendStackParamList } from '@navigation/types'
import { useSendScope } from '../../hooks/useSendScope'
import { useSendStore } from '../../hooks/useSendStore'
import {
    validateRecipient,
    type RecipientError,
} from '../../utils/validateRecipient'

export type UseRecipientScreenResult = {
    chainId: Optional<ChainId>
    input: string
    setInput: (text: string) => void
    error: Nullable<RecipientError>
    paste: () => Promise<void>
    isScannerOpen: boolean
    openScanner: () => void
    closeScanner: () => void
    handleScanned: (payload: string) => void
    next: () => void
    goBack: () => void
}

export const useRecipientScreen = (): UseRecipientScreenResult => {
    const navigation =
        useNavigation<NativeStackNavigationProp<SendStackParamList>>()
    const { asset, senderAddress } = useSendScope()
    const setRecipient = useSendStore(state => state.setRecipient)
    const [input, setText] = useState(
        () => useSendStore.getState().recipient ?? '',
    )
    const [error, setError] = useState<Nullable<RecipientError>>(null)
    const [isScannerOpen, setIsScannerOpen] = useState(false)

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
    }, [])

    const paste = useCallback(async () => {
        setInput(await Clipboard.getStringAsync())
    }, [setInput])

    // Only the address is taken from a payment link; its amount or asset never
    // reach the send. Anything else is checked exactly as typed text would be.
    const handleScanned = useCallback(
        (payload: string) => {
            setIsScannerOpen(false)
            const scanned = asset
                ? readScannedAddress(payload, [asset.chainId])
                : undefined
            const text = scanned?.status === 'found' ? scanned.address : payload
            setText(text)
            const result = validate(text)
            setError('error' in result ? result.error : null)
        },
        [asset, validate],
    )

    const openScanner = useCallback(() => setIsScannerOpen(true), [])
    const closeScanner = useCallback(() => setIsScannerOpen(false), [])

    const next = useCallback(() => {
        const result = validate(input)
        if ('error' in result) {
            setError(result.error)
            return
        }
        setRecipient(result.address)
        navigation.navigate('Amount')
    }, [validate, input, setRecipient, navigation])

    return {
        chainId: asset?.chainId,
        input,
        setInput,
        error,
        paste,
        isScannerOpen,
        openScanner,
        closeScanner,
        handleScanned,
        next,
        goBack: navigation.goBack,
    }
}
