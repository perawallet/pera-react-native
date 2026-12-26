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

import { useCallback } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useInboxInvalidator } from '@perawallet/wallet-core-messages'
import { invalidateMultisigPredicate } from '@perawallet/wallet-core-multisig'
import { onrampQueryKeys } from '@perawallet/wallet-core-onramp'
import { isAppLocked, useSecurityStore } from '@perawallet/wallet-core-security'
import {
    useDeviceProofSync,
    type ProofGate,
} from '@perawallet/wallet-core-signing'
import { useSwapHistoryInvalidator } from '@perawallet/wallet-core-swaps'

// Read when it counts: a lock reaches a render too late, and on a phone's return
// the check that decides about the lock is still to come.
const unlockedGate: ProofGate = {
    isOpen: () => !isAppLocked() && !useSecurityStore.getState().isLockCheckDue,
    subscribe: onChange => useSecurityStore.subscribe(onChange),
}

/**
 * Proves the wallet's keys behind the scenes, and reads the lists that a proof
 * opens again. In the extension only the main window mounts it.
 */
export const useDeviceProofLifecycle = ({
    isEnabled,
}: {
    isEnabled: boolean
}): void => {
    // The stored value starts locked, so a cold start waits for the unlock too.
    const isAppLockActive = useSecurityStore(state => state.isAppLockActive)
    const queryClient = useQueryClient()
    const { invalidate: invalidateInbox } = useInboxInvalidator()
    const { invalidate: invalidateSwapHistory } = useSwapHistoryInvalidator()

    const onProven = useCallback(() => {
        invalidateInbox()
        invalidateSwapHistory()
        void queryClient.invalidateQueries({
            predicate: invalidateMultisigPredicate,
        })
        void queryClient.invalidateQueries({
            queryKey: onrampQueryKeys.historyRoot(),
        })
    }, [invalidateInbox, invalidateSwapHistory, queryClient])

    useDeviceProofSync({
        isActive: isEnabled && !isAppLockActive,
        gate: unlockedGate,
        onProven,
    })
}
