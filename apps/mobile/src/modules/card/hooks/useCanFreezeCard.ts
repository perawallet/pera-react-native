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

import {
    CardStatus,
    useCardStatusQuery,
    useCardStore,
} from '@perawallet/wallet-core-card'
import { useCardScope } from './useCardScope'

/**
 * Whether the freeze and report flows should send a freeze. When the status
 * can't be read, the last known one decides: a second freeze could be refused
 * and block the report. If that isn't known either, freeze.
 */
export const useCanFreezeCard = (): boolean => {
    const { data: card } = useCardStatusQuery(useCardScope())
    const lastKnownStatus = useCardStore(state => state.lastKnownStatus)

    if (card === undefined) {
        return (
            lastKnownStatus !== CardStatus.Frozen &&
            lastKnownStatus !== CardStatus.Blocked
        )
    }
    return card?.status === CardStatus.Active
}
