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
import { getProvider } from '@perawallet/wallet-extension-provider'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { useWidgetWipeStore } from '@modules/widgets'
import type { WatchState } from '../protocol'
import { buildWatchState, qrKeyOf, type BuildWatchStateInput } from '../state'
import { useWatchStateSources } from './useWatchStateSources'

type Target =
    | { kind: 'loading' }
    | { kind: 'clear' }
    | { kind: 'push'; state: WatchState }

const HOUR_MS = 3_600_000

const targetOf = (sources: BuildWatchStateInput): Target => {
    if (!sources.hasAccounts) return { kind: 'clear' }
    const state = buildWatchState(sources)
    if (!state) return { kind: 'loading' }
    // A price sync that changes no figure is not worth a push, but the hour
    // counts, so "Updated" doesn't stay at the previous session's time.
    const updatedAt = Math.floor(state.updatedAt / HOUR_MS)
    return { kind: 'push', state: { ...state, updatedAt } }
}

// The accounts outlive the wipe's first clear, and must not be sent again.
const isWiping = () => useWidgetWipeStore.getState().isWiping

// Upstream refetches rebuild arrays with equal content; effects keyed on the
// returned value run only when the content changes.
const useStableByContent = <T>(value: T): T => {
    const key = JSON.stringify(value)
    const [stable, setStable] = useState({ key, value })
    if (stable.key !== key) {
        setStable({ key, value })
    }
    return stable.value
}

export const useWatchStateSync = (): void => {
    const sources = useWatchStateSources()

    const stableTarget = useStableByContent(targetOf(sources))

    // A cleared watch holds no files, so the lists go empty and fill again, and
    // the files are re-sent, when accounts return.
    const sendsFiles = sources.hasAccounts && !sources.isPrivacyMode
    const qrCodes = useStableByContent(
        sendsFiles
            ? sources.receive.map(({ address }) => ({
                  key: qrKeyOf(address),
                  payload: address,
              }))
            : [],
    )

    // Spans loading gaps, so content the watch already has is not sent again.
    const lastSentRef = useRef<Nullable<string>>(null)
    const updatedAtRef = useRef(sources.figuresUpdatedAt)
    updatedAtRef.current = sources.figuresUpdatedAt

    useEffect(() => {
        if (stableTarget.kind === 'loading') return
        if (stableTarget.kind === 'push' && isWiping()) return
        const key = JSON.stringify(stableTarget)
        if (key === lastSentRef.current) return
        lastSentRef.current = key

        const watch = getProvider().watch
        if (stableTarget.kind === 'clear') {
            void watch.clearState()
            return
        }
        void watch.pushState(
            JSON.stringify({
                ...stableTarget.state,
                updatedAt: updatedAtRef.current ?? 0,
            }),
        )
    }, [stableTarget])

    useEffect(() => {
        if (qrCodes.length > 0 && isWiping()) return
        void getProvider().watch.syncQrCodes(qrCodes)
    }, [qrCodes])
}
