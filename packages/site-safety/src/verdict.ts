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

import type { Optional } from '@perawallet/wallet-core-shared'
import type { SiteSafetyVerdict } from './models'

const VERDICT_TRAITS: Record<
    SiteSafetyVerdict['kind'],
    { isFlagged: boolean; canShowAsVerified: boolean }
> = {
    clear: { isFlagged: false, canShowAsVerified: true },
    unchecked: { isFlagged: false, canShowAsVerified: false },
    'look-alike': { isFlagged: true, canShowAsVerified: false },
    blocked: { isFlagged: true, canShowAsVerified: false },
}

/** Whether something was found against the site. */
export const isSiteFlagged = (verdict: SiteSafetyVerdict): boolean =>
    VERDICT_TRAITS[verdict.kind].isFlagged

/** Whether the site may carry a positive mark, such as a verified checkmark. */
export const canShowSiteAsVerified = (verdict: SiteSafetyVerdict): boolean =>
    VERDICT_TRAITS[verdict.kind].canShowAsVerified

/** An answer given without the lists, to be asked for again rather than kept. */
export const wasListUnread = (
    verdict: Optional<SiteSafetyVerdict>,
): boolean => {
    if (!verdict) return false
    switch (verdict.kind) {
        case 'unchecked': {
            return true
        }
        case 'look-alike': {
            return verdict.isListUnread === true
        }
        case 'clear':
        case 'blocked': {
            return false
        }
        default: {
            const exhaustive: never = verdict
            return exhaustive
        }
    }
}
