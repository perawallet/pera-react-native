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

import { useCallback, useEffect, useRef } from 'react'
import { onlineManager, focusManager } from '@tanstack/react-query'
import type { WalletMode } from '@perawallet/wallet-core-chain-contract'
import {
    useOnDeploymentSwitch,
    useWalletDeployment,
} from '@perawallet/wallet-core-chain-shared'
import {
    logger,
    useActiveLocale,
    type Nullable,
} from '@perawallet/wallet-core-shared'

import { useDevice } from './useDevice'
import { useIsDeviceRegistrationV4Enabled } from './registrationApi'
import { useDeviceStore } from '../store'
import type { DeviceAccountRegistration } from '../models'

export type UseDeviceRegistrationOptions = {
    /**
     * Invoked after a registration attempt whose `createdNew` is true — the
     * backend device record was created from scratch (no local id, or a
     * recreate fallback), rather than a clean PUT against an existing one.
     */
    onDeviceCreated?: (deployment: WalletMode) => void
    /**
     * One more edge a pending registration retries on, beside reconnect and
     * foreground: the extension retries once its integrity token lands, the
     * request's only credential there. Returns an unsubscribe.
     */
    subscribeToRetryEdge?: (onEdge: () => void) => () => void
    /**
     * Asked before every attempt. False leaves the registration pending
     * without a request: the extension's backend refuses one that carries no
     * credential, so it waits for the retry edge instead of being refused.
     */
    canRegister?: () => Promise<boolean>
}

/**
 * Drives best-effort device registration off deployment and account changes.
 * Mirrors Android's `DeviceRegistrationUseCase`; failures are logged, never
 * thrown — but marked pending so the reconnect/foreground recovery below
 * heals them.
 */
export const useDeviceRegistration = (
    accounts: DeviceAccountRegistration[],
    options?: UseDeviceRegistrationOptions,
): void => {
    const deployment = useWalletDeployment()
    const { registerDevice, clearDevicePushToken } = useDevice()
    const setRegistrationPending = useDeviceStore(
        state => state.setRegistrationPending,
    )
    const isRegistrationPending = useDeviceStore(state =>
        state.pendingRegistrationDeployments.includes(deployment),
    )

    // Kept live every render (not just in an effect) so the mount effect and
    // the retry closure below always call the latest callback without being
    // listed as an effect dependency — mirrors `retryArgsRef` further down.
    const optionsRef = useRef(options)
    optionsRef.current = options

    // Callers derive `accounts` from the accounts store array, which gets a
    // new reference on every store write (incl. background sync ticks). Key
    // the effect on a stable serialization so it only refires when something
    // the backend actually receives changed — one store write or a reorder
    // must not mean one device registration. Account *names* are deliberately
    // absent: the API doesn't carry them, so renaming must not re-register.
    const accountsKey = accounts
        .map(
            account =>
                `${account.chainId}|${account.address}|${account.accountType}|${account.receiveNotifications ? '1' : '0'}`,
        )
        .sort()
        .join('\n')

    // A mute change re-registers like an account change; sorted so reordering
    // the same set doesn't.
    const mutedChainsKey = useDeviceStore(state =>
        [...state.mutedChainIds].sort().join(','),
    )

    // Switching API versions changes what the backend holds (v3 carries only
    // the chains it always did), so a flip must re-register. Selected through
    // the overrides store so a developer override re-renders too; a fetched
    // remote value is re-read on the next render.
    const isV4 = useIsDeviceRegistrationV4Enabled()

    const registrationRequests = useDeviceStore(
        state => state.registrationRequests,
    )

    // The key is a digest, not a payload — keep the real array in a ref so
    // the effect and the retry closure both send the current registrations
    // without listing an unstable array in the dependency list.
    const accountsRef = useRef(accounts)
    accountsRef.current = accounts

    // The device record carries the app's language, so changing it in Settings
    // must re-register or pushes keep arriving in the old one.
    const locale = useActiveLocale()

    // Stop the server pushing to the deployment we just left.
    useOnDeploymentSwitch(previousDeployment => {
        clearDevicePushToken(previousDeployment).catch(error => {
            logger.warn('Device push-token cleanup failed', {
                source: 'useDeviceRegistration',
                error,
            })
        })
    })

    // Single-flight guard shared by the mount registration and the recovery
    // retry below, so an edge firing mid-attempt can't stack a concurrent PUT.
    // The monotonic attempt token keeps a stale attempt (deps changed before
    // it settled) from flipping the pending flag or releasing the lock a
    // newer attempt now owns.
    const inFlightRef = useRef(false)
    const attemptIdRef = useRef(0)

    const registerIfAllowed = useCallback(
        async (
            register: typeof registerDevice,
            isCurrent: () => boolean,
        ): Promise<Nullable<Awaited<ReturnType<typeof registerDevice>>>> => {
            const canRegister = optionsRef.current?.canRegister
            if (canRegister && !(await canRegister())) return null
            // Sent late, it would restore the push token on a deployment the
            // user left while this waited.
            if (!isCurrent()) return null
            return register(accountsRef.current)
        },
        [],
    )

    // (Re)register on mount, when the account set or app language changes, and
    // on the new deployment after a switch, and once per registration request.
    useEffect(() => {
        const attemptId = ++attemptIdRef.current
        const isCurrent = () => attemptIdRef.current === attemptId
        inFlightRef.current = true
        registerIfAllowed(registerDevice, isCurrent)
            .then(result => {
                if (!isCurrent()) return
                setRegistrationPending(deployment, result === null)
                if (result === null) return
                if (result.createdNew) {
                    optionsRef.current?.onDeviceCreated?.(deployment)
                }
            })
            .catch(error => {
                if (isCurrent()) setRegistrationPending(deployment, true)
                logger.warn('Device registration failed', {
                    source: 'useDeviceRegistration',
                    error,
                })
            })
            .finally(() => {
                if (isCurrent()) inFlightRef.current = false
            })
    }, [
        accountsKey,
        mutedChainsKey,
        locale,
        deployment,
        isV4,
        registrationRequests,
        registerDevice,
        registerIfAllowed,
        setRegistrationPending,
    ])

    // A failed registration used to stay silently unregistered (no push
    // notifications) until the account set or deployment changed. While one is
    // pending, retry on the reconnect and foreground edges with the same
    // list the mount path registers. The app wires these managers in
    // QueryProvider (AppState -> focusManager) and the network module
    // (connectivity -> onlineManager).
    const retryArgsRef = useRef({ registerDevice })
    retryArgsRef.current = { registerDevice }

    useEffect(() => {
        if (!isRegistrationPending) return

        const retry = () => {
            if (inFlightRef.current) return
            if (!onlineManager.isOnline()) return
            const attemptId = ++attemptIdRef.current
            const isCurrent = () => attemptIdRef.current === attemptId
            inFlightRef.current = true
            registerIfAllowed(retryArgsRef.current.registerDevice, isCurrent)
                .then(result => {
                    if (!isCurrent() || result === null) return
                    setRegistrationPending(deployment, false)
                    if (result.createdNew) {
                        optionsRef.current?.onDeviceCreated?.(deployment)
                    }
                })
                .catch(error => {
                    logger.warn('Device registration retry failed', {
                        source: 'useDeviceRegistration',
                        error,
                    })
                })
                .finally(() => {
                    if (isCurrent()) inFlightRef.current = false
                })
        }

        const unsubscribeOnline = onlineManager.subscribe(isOnline => {
            if (isOnline) retry()
        })
        const unsubscribeFocus = focusManager.subscribe(isFocused => {
            if (isFocused) retry()
        })
        const unsubscribeEdge =
            optionsRef.current?.subscribeToRetryEdge?.(retry)
        return () => {
            unsubscribeOnline()
            unsubscribeFocus()
            unsubscribeEdge?.()
        }
    }, [
        isRegistrationPending,
        deployment,
        registerIfAllowed,
        setRegistrationPending,
    ])
}
