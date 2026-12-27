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
import { create } from 'zustand'
import { logger, withTimeout } from '@perawallet/wallet-core-shared'

// A page that does not unmount must not hold a wipe.
const UNMOUNT_WAIT_MS = 1000

// lanekeep-ignore-next-line pera/store-in-wipe-registry reason: the wipe sets and resets it around its own browser data clear
const useWebViewSuspensionStore = create<boolean>(() => false)

let mountedWebViews = 0
const unmountWaiters: (() => void)[] = []

/** Whether the caller must render no web view. Counts the one it renders otherwise. */
export const useWebViewSuspension = (): boolean => {
    const isSuspended = useWebViewSuspensionStore()

    useEffect(() => {
        if (isSuspended) return
        mountedWebViews += 1
        return () => {
            mountedWebViews -= 1
            if (mountedWebViews > 0) return
            for (const resolve of unmountWaiters.splice(0)) resolve()
        }
    }, [isSuspended])

    return isSuspended
}

/**
 * Unmounts every in-app browser page, so none can write site data back while
 * it is being cleared. Resolves once React has unmounted them, with the
 * function that lets pages mount again. The platform destroys a web view after
 * that, on its own thread: a write it had already started can still land.
 */
export const suspendWebViews = async (): Promise<() => void> => {
    useWebViewSuspensionStore.setState(true)
    if (mountedWebViews > 0) {
        try {
            await withTimeout(
                new Promise<void>(resolve => unmountWaiters.push(resolve)),
                UNMOUNT_WAIT_MS,
                'Closing the in-app browser',
            )
        } catch (error) {
            logger.warn('An in-app browser page is still open', { error })
        }
    }
    return () => useWebViewSuspensionStore.setState(false)
}
