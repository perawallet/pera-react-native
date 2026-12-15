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
import type { GroupableHolding, GroupedHoldingMember } from './groupedHoldings'
import { isNativeGroupHolding } from './groupIconMember'

// A stored 0 is a real price but has nothing to show, so it must not shadow a later member's.
const hasUsdPrice = <T extends GroupableHolding>(
    member: GroupedHoldingMember<T>,
): boolean => member.usdPrice !== null && !member.usdPrice.isZero()

/** The member whose price the group header shows: the native one when priced, else the first priced one. */
export const groupPriceMemberOf = <T extends GroupableHolding>(
    members: GroupedHoldingMember<T>[],
): Optional<GroupedHoldingMember<T>> =>
    members.find(
        member => isNativeGroupHolding(member.holding) && hasUsdPrice(member),
    ) ?? members.find(hasUsdPrice)
