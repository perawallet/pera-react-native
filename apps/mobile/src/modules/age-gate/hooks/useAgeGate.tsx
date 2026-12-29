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
    applyDeclaration,
    resolveAgeGate,
    useAgeGateStore,
    type AgeGateStatus,
} from '@perawallet/wallet-core-device'
import {
    logger,
    toError,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { useHasStalled } from '@hooks/useHasStalled'
import { useIsAnimationVisible } from '@hooks/useIsAnimationVisible'
import { useRunAfterDelay } from '@hooks/useRunAfterDelay'
import { useBottomSheet, useBottomSheetStore } from '@modules/bottom-sheet'
import { AgeDeclarationContent } from '@modules/age-gate/components/AgeDeclarationContent'

export const DEFERRED_RECHECK_DELAY_MS = 1000
export const AGE_DECLARATION_SHEET_ID = 'age-declaration'

type UseAgeGateResult = {
    status: AgeGateStatus
    isAdult: boolean
    isChecking: boolean
    hasStalled: boolean
    retry: () => void
}

const isDeclaration = ({ id }: { id: string }): boolean =>
    id === AGE_DECLARATION_SHEET_ID

const logFailure = (error: unknown): void => {
    logger.error(toError(error), { step: 'useAgeGate' })
}

/**
 * Asks the user's age, but only while the gate is on screen: the app in the
 * foreground, its screen focused and no lock overlay over it.
 */
export const useAgeGate = (): UseAgeGateResult => {
    const status = useAgeGateStore(state => state.status) ?? 'unknown'
    const isDeclarationOpen = useBottomSheetStore(state =>
        state.requests.some(isDeclaration),
    )
    const { request, dismiss } = useBottomSheet()
    const isVisible = useIsAnimationVisible()
    const { schedule, cancel } = useRunAfterDelay()

    const [isRechecking, setIsRechecking] = useState(false)
    const [isDeclarationDue, setIsDeclarationDue] = useState(false)
    const [attempt, setAttempt] = useState(0)
    const [retryCount, setRetryCount] = useState(0)
    const latestAttempt = useRef(0)
    const askedAttempt = useRef<Nullable<number>>(null)
    // Read by the ask effect: a decision can land after the render it runs for.
    const isQuestionWanted = useRef(false)

    // A stored minor is only checked again when the user asks for it.
    const isChecking =
        status !== 'adult' && (isRechecking || status !== 'minor')
    const canAsk = isChecking && isVisible && !isDeclarationOpen
    const hasStalled = useHasStalled(canAsk, retryCount)

    const nextAttempt = useCallback(() => {
        latestAttempt.current += 1
        setAttempt(latestAttempt.current)
    }, [])

    const setQuestionDue = useCallback((isDue: boolean) => {
        isQuestionWanted.current = isDue
        setIsDeclarationDue(isDue)
    }, [])

    const finishCheck = useCallback(() => {
        setIsRechecking(false)
        setQuestionDue(false)
        nextAttempt()
    }, [nextAttempt, setQuestionDue])

    // A subscription rather than the rendered status: a decision can repeat the
    // stored value.
    useEffect(
        () =>
            useAgeGateStore.subscribe(({ status: decided }) => {
                // A null status is a reset, not a decision.
                if (decided) finishCheck()
            }),
        [finishCheck],
    )

    // Once per attempt: losing visibility while a check runs must not repeat
    // it, or coming back from the system prompt would ask twice.
    useEffect(() => {
        if (!canAsk || isDeclarationDue || askedAttempt.current === attempt) {
            return
        }
        askedAttempt.current = attempt

        const check = async () => {
            const result = await resolveAgeGate(
                isRechecking ? { force: true } : {},
            )
            // A replaced attempt's decision reaches the subscription; an
            // outdated answer must not end the newer check.
            if (latestAttempt.current !== attempt) return
            if (result.kind === 'resolved') finishCheck()
            else if (result.kind === 'needs-declaration') {
                setQuestionDue(true)
            } else schedule(nextAttempt, DEFERRED_RECHECK_DELAY_MS)
        }
        check().catch(logFailure)
    }, [
        attempt,
        canAsk,
        finishCheck,
        isDeclarationDue,
        isRechecking,
        nextAttempt,
        schedule,
        setQuestionDue,
    ])

    useEffect(() => {
        if (!isDeclarationDue || !isQuestionWanted.current) return
        // Read the store, not the render: another gate may have asked in this
        // same commit.
        if (
            !canAsk ||
            useBottomSheetStore.getState().requests.some(isDeclaration)
        ) {
            return
        }
        setQuestionDue(false)

        const ask = async () => {
            // Watched by the question, not the gate: the sheet outlives a gate
            // that unmounts, and a reply must not overwrite a decision.
            let isWithdrawn = false
            const unwatch = useAgeGateStore.subscribe(({ status: decided }) => {
                if (!decided) return
                isWithdrawn = true
                dismiss(AGE_DECLARATION_SHEET_ID)
            })
            let answer: Optional<boolean>
            try {
                answer = await request<boolean>({
                    id: AGE_DECLARATION_SHEET_ID,
                    contents: <AgeDeclarationContent />,
                    options: {
                        size: 'auto',
                        enablePanDownToClose: false,
                        enableCloseOnBackdropPress: false,
                    },
                })
            } finally {
                // Before applyDeclaration, whose own write is not a withdrawal.
                unwatch()
            }
            if (isWithdrawn) return
            // Closed from outside, e.g. torn down with the sheets: there is no
            // reply to store.
            if (answer === undefined) {
                setQuestionDue(true)
                return
            }
            applyDeclaration(answer)
        }
        ask().catch(logFailure)
    }, [canAsk, dismiss, isDeclarationDue, request, setQuestionDue])

    const retry = useCallback(() => {
        cancel()
        setQuestionDue(false)
        setIsRechecking(true)
        setRetryCount(count => count + 1)
        nextAttempt()
    }, [cancel, nextAttempt, setQuestionDue])

    return {
        status,
        isAdult: status === 'adult',
        isChecking,
        hasStalled,
        retry,
    }
}
