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

import { type PropsWithChildren } from 'react'

import {
    useAgeGate,
    AgeRestrictedFallback,
    AgeGateLoading,
} from '@modules/age-gate'

export const AgeGated = ({ children }: PropsWithChildren) => {
    const { isAdult, isChecking, hasStalled, retry } = useAgeGate()

    if (isAdult) return <>{children}</>

    // No decision yet must not look like a refusal. The self-declaration sheet,
    // when offered, floats over this screen.
    if (isChecking) {
        return <AgeGateLoading onRetry={hasStalled ? retry : undefined} />
    }

    return <AgeRestrictedFallback onRetry={retry} />
}
