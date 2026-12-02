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
    useNavigation,
    type NavigationProp,
    type ParamListBase,
} from '@react-navigation/native'
import { addressOn, useSelectedAccount } from '@perawallet/wallet-core-accounts'
import { zeroBytes } from '@perawallet/wallet-core-kms'
import { logger, toError, type Nullable } from '@perawallet/wallet-core-shared'
import { useHomeChainScope } from '@hooks/useHomeChainScope'
import { usePreventScreenCapture } from '@hooks/usePreventScreenCapture'
import { useRequirePinVerification } from '@modules/security'
import { useMnemonicForAddress } from '../../hooks/useMnemonicForAddress'

const SCREEN_CAPTURE_TAG = 'backup-show-phrase'

export type ShowPhraseMode = 'onboarding' | 'backup' | 'settings'

// Onboarding comes straight from setting the PIN. The backup flow and
// Settings can be reached by anyone holding the unlocked phone, so they ask
// again. Settings only shows the phrase; the other two go on to verify it.
const MODE_BEHAVIOUR: Record<
    ShowPhraseMode,
    { requiresPin: boolean; continuesToVerify: boolean }
> = {
    onboarding: { requiresPin: false, continuesToVerify: true },
    backup: { requiresPin: true, continuesToVerify: true },
    settings: { requiresPin: true, continuesToVerify: false },
}

export type UseShowPhraseScreenResult = {
    /**
     * Wordlist indices, not words: each word is resolved at render so the
     * full phrase is never held as a `string[]`. See `mnemonicIndexToWord`.
     */
    wordIndices: Nullable<Uint16Array>
    isLoading: boolean
    hasError: boolean
    isPinGateResolved: boolean
    /** Continue goes on to verify the phrase rather than closing. */
    continuesToVerify: boolean
    onContinue: () => void
    retry: () => void
}

export const useShowPhraseScreen = (
    mode: ShowPhraseMode,
): UseShowPhraseScreenResult => {
    usePreventScreenCapture(SCREEN_CAPTURE_TAG)
    // Mounted in the onboarding stack, and in the main one for backup and settings.
    const navigation = useNavigation<NavigationProp<ParamListBase>>()
    const account = useSelectedAccount()
    const scope = useHomeChainScope()
    const address = account ? addressOn(account, scope) : undefined
    const { executeWithMnemonic } = useMnemonicForAddress(address, account)
    const requirePinVerification = useRequirePinVerification()
    // The buffer is held in a ref as well as state because the unmount wipe
    // has to happen outside React's update queue: a `setState` updater is
    // not invoked on an unmounted fiber, so zeroing inside one is a no-op
    // exactly when the unmount cleanup needs it.
    const bufferRef = useRef<Nullable<Uint16Array>>(null)
    const [indices, setIndices] = useState<Nullable<Uint16Array>>(null)
    const [isLoading, setIsLoading] = useState(true)
    const [hasError, setHasError] = useState(false)
    const [fetchToken, setFetchToken] = useState(0)
    const { requiresPin, continuesToVerify } = MODE_BEHAVIOUR[mode]
    const [isPinGateResolved, setIsPinGateResolved] = useState(!requiresPin)

    useEffect(() => {
        if (!requiresPin) return
        let cancelled = false
        requirePinVerification()
            .then(isVerified => {
                if (cancelled) return
                if (isVerified) setIsPinGateResolved(true)
                else navigation.goBack()
            })
            .catch(err => {
                // Nothing renders until the gate passes, so staying would strand
                // the user on an empty screen.
                logger.error('ShowPhrase: PIN verification failed', {
                    error: toError(err).message,
                })
                if (!cancelled) navigation.goBack()
            })
        return () => {
            cancelled = true
        }
    }, [requiresPin, requirePinVerification, navigation])

    // Zero the retained index buffer before dropping it so the phrase
    // doesn't linger in memory waiting on GC. State and ref share one
    // buffer, so this also wipes what the grid renders; `setIndices` lands
    // in the same synchronous block, so no render observes the zeroed copy.
    const clearIndices = useCallback(() => {
        zeroBytes(bufferRef.current)
        bufferRef.current = null
        setIndices(null)
    }, [])

    const retainIndices = useCallback((source: Uint16Array) => {
        // Wipe the buffer being replaced — re-fetch on focus would
        // otherwise leave one behind per visit.
        zeroBytes(bufferRef.current)
        const retained = source.slice()
        bufferRef.current = retained
        setIndices(retained)
    }, [])

    useEffect(() => {
        if (!isPinGateResolved) return
        let cancelled = false
        setIsLoading(true)
        setHasError(false)
        executeWithMnemonic(src => {
            // Retain a zeroable copy of the index buffer; the words are
            // derived at render and never put into state. executeWithMnemonic
            // wipes its own copy once this handler returns.
            if (!cancelled) retainIndices(src)
        })
            .catch(err => {
                logger.error('ShowPhrase: failed to retrieve mnemonic', {
                    error: toError(err).message,
                })
                if (!cancelled) setHasError(true)
            })
            .finally(() => {
                if (!cancelled) setIsLoading(false)
            })
        return () => {
            cancelled = true
        }
    }, [isPinGateResolved, executeWithMnemonic, fetchToken, retainIndices])

    const retry = useCallback(() => {
        setFetchToken(previous => previous + 1)
    }, [])

    // Native stack keeps this screen mounted while VerifyPhrase sits on top,
    // so returning fires a focus event, not a remount; re-fetch on focus.
    useEffect(() => navigation.addListener('focus', retry), [navigation, retry])

    useEffect(() => () => clearIndices(), [clearIndices])

    const onContinue = useCallback(() => {
        // Zero the buffer before leaving so the phrase doesn't linger in
        // memory behind the next screen; returning re-fetches it.
        clearIndices()
        if (continuesToVerify) navigation.navigate('VerifyPhrase')
        else navigation.goBack()
    }, [continuesToVerify, navigation, clearIndices])

    return {
        wordIndices: indices,
        isLoading,
        hasError,
        isPinGateResolved,
        continuesToVerify,
        onContinue,
        retry,
    }
}
