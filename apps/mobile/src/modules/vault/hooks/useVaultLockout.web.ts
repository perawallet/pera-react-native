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

import { useCallback, useEffect, useState } from 'react'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import { getLockoutRemainingSeconds } from '@perawallet/wallet-extension-vault-chrome'

type UseVaultLockoutResult = {
    /** 0 while no lockout runs. */
    lockoutSeconds: number
    /** True once the persisted lockout has been read. */
    isLockoutChecked: boolean
    startLockout: (seconds: number) => void
    /** Call after a refused password: that attempt may have started a lockout. */
    refreshLockout: () => Promise<void>
}

/**
 * The vault keeps one lockout for every password and passkey attempt; this
 * shows it. The vault enforces it on its own.
 */
export const useVaultLockout = (): UseVaultLockoutResult => {
    // On performance.now(), like the vault's own lockout, so moving the system
    // clock can't clear the countdown.
    const [lockoutEndTime, setLockoutEndTime] = useState<Nullable<number>>(null)
    const [lockoutSeconds, setLockoutSeconds] = useState(0)
    const [isLockoutChecked, setIsLockoutChecked] = useState(false)

    const startLockout = useCallback((seconds: number): void => {
        setLockoutEndTime(performance.now() + seconds * 1000)
        // The countdown effect would set this one commit later, and until then
        // isLockoutChecked would stand beside a stale 0.
        setLockoutSeconds(seconds)
    }, [])

    const refreshLockout = useCallback(async (): Promise<void> => {
        try {
            const seconds = await getLockoutRemainingSeconds()
            if (seconds > 0) startLockout(seconds)
        } catch (error) {
            // The next attempt checks the lockout itself.
            logger.warn('Reading the vault lockout failed', { error })
        }
    }, [startLockout])

    useEffect(() => {
        void refreshLockout().then(() => setIsLockoutChecked(true))
    }, [refreshLockout])

    // Keyed off the end time, not the tick count, so the interval isn't torn
    // down and recreated every second.
    useEffect(() => {
        if (lockoutEndTime === null) {
            setLockoutSeconds(0)
            return
        }
        let cancelled = false
        let isRereading = false
        const updateRemaining = (): void => {
            const remaining = Math.max(
                0,
                Math.ceil((lockoutEndTime - performance.now()) / 1000),
            )
            setLockoutSeconds(remaining)
            if (remaining > 0 || isRereading) return
            // The vault clears a served lockout only when a read finds it
            // past this context's deadline, so reading at 0 is what keeps a
            // closed popup from serving the full window again on reopen.
            isRereading = true
            getLockoutRemainingSeconds()
                .then(seconds => {
                    if (cancelled) return
                    setLockoutEndTime(
                        seconds > 0 ? performance.now() + seconds * 1000 : null,
                    )
                })
                .catch(() => {
                    // The next attempt checks the lockout itself.
                    if (!cancelled) setLockoutEndTime(null)
                })
        }
        updateRemaining()
        const interval = setInterval(updateRemaining, 1000)
        return () => {
            cancelled = true
            clearInterval(interval)
        }
    }, [lockoutEndTime])

    return { lockoutSeconds, isLockoutChecked, startLockout, refreshLockout }
}
