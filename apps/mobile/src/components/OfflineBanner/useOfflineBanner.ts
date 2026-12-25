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

import { useEffect, useRef, useState } from 'react'
import type { ViewStyle } from 'react-native'
import type { AnimatedStyle } from 'react-native-reanimated'
import { useNetworkStatus, useOfflineFeedbackStore } from '@modules/network'
import { useLanguage } from '@hooks/useLanguage'
import { useStatusBannerMotion } from '@hooks/useStatusBannerMotion'
import {
    OFFLINE_BANNER_EXPANDED_MS,
    OFFLINE_BANNER_REEXPANDED_MS,
    OFFLINE_RECONNECT_DISPLAY_MS,
} from '@constants/ui'
import type { Nullable } from '@perawallet/wallet-core-shared'

type OfflineBannerMode = 'offline' | 'reconnected'

type UseOfflineBannerResult = {
    isVisible: boolean
    mode: OfflineBannerMode
    label: string
    description: string
    isExpanded: boolean
    isExplanationRendered: boolean
    entryAnimatedStyle: AnimatedStyle<ViewStyle>
    explanationAnimatedStyle: AnimatedStyle<ViewStyle>
}

export const useOfflineBanner = (): UseOfflineBannerResult => {
    const { hasInternet } = useNetworkStatus()
    const { t } = useLanguage()
    const emphasisNonce = useOfflineFeedbackStore(state => state.emphasisNonce)
    const [isReconnectedVisible, setIsReconnectedVisible] = useState(false)
    const previousHasInternet = useRef(hasInternet)
    const previousEmphasisNonce = useRef(emphasisNonce)
    const timerRef = useRef<Nullable<ReturnType<typeof setTimeout>>>(null)

    const isVisible = !hasInternet || isReconnectedVisible

    const {
        isExpanded,
        isExplanationRendered,
        expandFor,
        collapse,
        entryAnimatedStyle,
        explanationAnimatedStyle,
    } = useStatusBannerMotion(isVisible)

    useEffect(() => {
        const wasOffline = previousHasInternet.current === false
        previousHasInternet.current = hasInternet

        const clearTimer = () => {
            if (timerRef.current) {
                clearTimeout(timerRef.current)
                timerRef.current = null
            }
        }

        if (!hasInternet) {
            // Offline again — kill any pending reconnect dismissal.
            clearTimer()
            setIsReconnectedVisible(false)
            expandFor(OFFLINE_BANNER_EXPANDED_MS)
            return
        }

        // The reconnected pill never carries the explanation.
        collapse()

        if (wasOffline) {
            setIsReconnectedVisible(true)
            clearTimer()
            timerRef.current = setTimeout(() => {
                setIsReconnectedVisible(false)
                timerRef.current = null
            }, OFFLINE_RECONNECT_DISPLAY_MS)
        }
    }, [hasInternet, expandFor, collapse])

    useEffect(() => {
        if (emphasisNonce === previousEmphasisNonce.current) return
        previousEmphasisNonce.current = emphasisNonce
        if (hasInternet) return

        expandFor(OFFLINE_BANNER_REEXPANDED_MS)
    }, [emphasisNonce, hasInternet, expandFor])

    useEffect(
        () => () => {
            if (timerRef.current) clearTimeout(timerRef.current)
        },
        [],
    )

    const mode: OfflineBannerMode = hasInternet ? 'reconnected' : 'offline'
    const label =
        mode === 'offline' ? t('common.offline_mode') : t('common.back_online')
    const description = t('common.offline_mode_description')

    return {
        isVisible,
        mode,
        label,
        description,
        isExpanded,
        isExplanationRendered,
        entryAnimatedStyle,
        explanationAnimatedStyle,
    }
}
