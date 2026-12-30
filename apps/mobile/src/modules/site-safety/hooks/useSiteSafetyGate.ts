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
import {
    useSiteSafetyQuery,
    type AssessSiteSafetyParams,
    type SiteSafetyVerdict,
} from '@perawallet/wallet-core-site-safety'
import { hasSiteToCheck } from '../utils/hasSiteToCheck'

export type UseSiteSafetyGateResult = {
    verdict: SiteSafetyVerdict
    isChecking: boolean
    isBlockedViewShown: boolean
    isLookAlikeWarningShown: boolean
    isUncheckedWarningShown: boolean
    /** False until the check settles and any block or warning has been passed. */
    isApprovalAllowed: boolean
    isContinueAnywayRevealed: boolean
    isRiskAcknowledged: boolean
    handleRevealContinueAnyway: () => void
    handleToggleRiskAcknowledged: () => void
    handleContinueAnyway: () => void
    handleAcknowledgeLookAlike: () => void
    handleContinueUnchecked: () => void
}

export const useSiteSafetyGate = (
    params: AssessSiteSafetyParams,
): UseSiteSafetyGateResult => {
    const { verdict, isChecking } = useSiteSafetyQuery({
        ...params,
        isEnabled: hasSiteToCheck(params),
    })
    const [isContinueAnywayRevealed, setIsContinueAnywayRevealed] =
        useState(false)
    const [isRiskAcknowledged, setIsRiskAcknowledged] = useState(false)
    const [hasContinuedAnyway, setHasContinuedAnyway] = useState(false)
    const [hasAcknowledgedLookAlike, setHasAcknowledgedLookAlike] =
        useState(false)
    const [hasContinuedUnchecked, setHasContinuedUnchecked] = useState(false)

    // Each kind keeps its own flag, so passing one warning never passes another.
    const isPassedByKind: Record<SiteSafetyVerdict['kind'], boolean> = {
        clear: true,
        unchecked: hasContinuedUnchecked,
        'look-alike': hasAcknowledgedLookAlike,
        blocked: hasContinuedAnyway,
    }
    const isPassed = isPassedByKind[verdict.kind]
    const isWarningShown = !isChecking && !isPassed
    const isBlockedViewShown = isWarningShown && verdict.kind === 'blocked'
    const isLookAlikeWarningShown =
        isWarningShown && verdict.kind === 'look-alike'
    const isUncheckedWarningShown =
        isWarningShown && verdict.kind === 'unchecked'

    const handleRevealContinueAnyway = useCallback((): void => {
        setIsContinueAnywayRevealed(true)
    }, [])

    const handleToggleRiskAcknowledged = useCallback((): void => {
        setIsRiskAcknowledged(previous => !previous)
    }, [])

    const handleContinueAnyway = useCallback((): void => {
        if (!isRiskAcknowledged) return
        setHasContinuedAnyway(true)
    }, [isRiskAcknowledged])

    const handleAcknowledgeLookAlike = useCallback((): void => {
        setHasAcknowledgedLookAlike(true)
    }, [])

    const handleContinueUnchecked = useCallback((): void => {
        setHasContinuedUnchecked(true)
    }, [])

    return {
        verdict,
        isChecking,
        isBlockedViewShown,
        isLookAlikeWarningShown,
        isUncheckedWarningShown,
        isApprovalAllowed: !isChecking && isPassed,
        isContinueAnywayRevealed,
        isRiskAcknowledged,
        handleRevealContinueAnyway,
        handleToggleRiskAcknowledged,
        handleContinueAnyway,
        handleAcknowledgeLookAlike,
        handleContinueUnchecked,
    }
}
