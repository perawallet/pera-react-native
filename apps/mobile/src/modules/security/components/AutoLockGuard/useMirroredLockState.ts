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

import { useEffect } from 'react'
import { useSecurityStore } from '@perawallet/wallet-core-security'
import { useBottomSheetStore } from '@modules/bottom-sheet'

type UseMirroredLockStateResult = {
    setAppLockActive: (isActive: boolean) => void
    setLockCheckDue: (isDue: boolean) => void
}

export const useMirroredLockState = (
    isGuardActive: boolean,
): UseMirroredLockStateResult => {
    const setAppLockActive = useSecurityStore(state => state.setAppLockActive)
    const setLockCheckDue = useSecurityStore(state => state.setLockCheckDue)
    const setPresentationHeld = useBottomSheetStore(
        state => state.setPresentationHeld,
    )

    // Mirror the guard overlay outward: the bottom-sheet hold is what keeps
    // ALL sheets from painting into the covered layer and "popping in" the
    // moment the PIN is accepted — BottomSheetManager reads it
    // directly. The security-store flag stays mirrored for any non-sheet
    // consumer.
    useEffect(() => {
        setAppLockActive(isGuardActive)
        setPresentationHeld(isGuardActive, 'app-lock')
    }, [setAppLockActive, setPresentationHeld, isGuardActive])
    // Never leave the flags stuck on if the guard unmounts (route-tree swap) —
    // a stale `true` would hold sheets forever.
    useEffect(
        () => () => {
            setAppLockActive(false)
            setLockCheckDue(false)
            setPresentationHeld(false, 'app-lock')
        },
        [setAppLockActive, setLockCheckDue, setPresentationHeld],
    )

    return { setAppLockActive, setLockCheckDue }
}
