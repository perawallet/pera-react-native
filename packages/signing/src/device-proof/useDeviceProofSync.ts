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

import { useEffect, useRef } from 'react'
import { focusManager, onlineManager } from '@tanstack/react-query'
import type { WalletMode } from '@perawallet/wallet-core-chain-contract'
import { useWalletDeployment } from '@perawallet/wallet-core-chain-shared'
import {
    deviceIdForDeployment,
    replaceDevice,
    useDeploymentDeviceID,
    useDeviceStore,
    useIsDeviceProofsActive,
    type DeviceState,
} from '@perawallet/wallet-core-device'
import { logger, type Optional } from '@perawallet/wallet-core-shared'
import { isSecretRefused } from './proveKeys'
import { syncDeviceProofs } from './syncDeviceProofs'

const RETRY_DELAYS_MS = [30_000, 120_000, 600_000]

const retryDelayOf = (attempt: number): number =>
    RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)]

/**
 * How often this session a deployment got another device or had its secret
 * refused. Kept over an unlock: a broken server could make this go round for
 * ever.
 */
const setbacks = new Map<WalletMode, number>()

/** Tests only: the map above outlives a mounted hook. */
export const clearProofSetbacksForTests = (): void => setbacks.clear()

/** Tells whether the app may sign now. A change of it need not render first. */
export type ProofGate = {
    isOpen: () => boolean
    subscribe: (onChange: () => void) => () => void
}

const acceptedKeysOf = (
    state: DeviceState,
    deployment: WalletMode,
): Optional<string> =>
    state.registeredAccounts[deployment]
        ?.map(
            ({ chainId, address, accountType }) =>
                `${chainId}|${address}|${accountType}`,
        )
        .sort()
        .join('\n')

const isPending = (state: DeviceState, deployment: WalletMode): boolean =>
    state.pendingRegistrationDeployments.includes(deployment)

/** Proves the keys of one deployment now and again when needed, until stopped. */
const startProofRuns = (
    deployment: WalletMode,
    gate: ProofGate,
    onProven: () => void,
): (() => void) => {
    let isStopped = false
    let isRunning = false
    let isAskedAgain = false
    let isRunNeeded = false
    let failures = 0
    let timer: Optional<ReturnType<typeof setTimeout>>
    const currentId = () =>
        deviceIdForDeployment(useDeviceStore.getState(), deployment)
    const mayRun = () => !isStopped && gate.isOpen()

    const runAfter = (delay: number): void => {
        clearTimeout(timer)
        if (isStopped) return
        isRunNeeded = true
        timer = setTimeout(() => void run(), delay)
    }

    /** Whether nothing is left to do for the device. */
    const replace = async (): Promise<boolean> => {
        if (!mayRun()) return false
        try {
            await replaceDevice(deployment)
            return true
        } catch (error) {
            logger.warn('The device was not replaced', { deployment, error })
            return false
        }
    }

    const run = async (): Promise<void> => {
        if (isStopped) return
        clearTimeout(timer)
        if (isRunning) {
            isAskedAgain = true
            return
        }
        if (
            !onlineManager.isOnline() ||
            !focusManager.isFocused() ||
            !mayRun()
        ) {
            isRunNeeded = true
            return
        }
        isRunning = true
        isAskedAgain = false
        isRunNeeded = false
        const deviceId = currentId()
        const { outcome, provenCount, mustReplaceDevice } =
            await syncDeviceProofs(deployment, mayRun)
        if (provenCount > 0) onProven()
        const isToReplace = mustReplaceDevice && deviceId === currentId()
        const hasFailed =
            outcome === 'incomplete' || (isToReplace && !(await replace()))
        isRunning = false
        if (isAskedAgain) {
            void run()
        } else if (hasFailed) {
            runAfter(retryDelayOf(failures))
            failures++
        } else {
            failures = 0
        }
    }

    // The first one gets its proof at once. A later one may come from a server
    // that refuses whatever was just proven.
    const runAfterSetback = (): void => {
        const count = setbacks.get(deployment) ?? 0
        setbacks.set(deployment, count + 1)
        if (count === 0) void run()
        else runAfter(retryDelayOf(count - 1))
    }

    const followStore = (state: DeviceState, before: DeviceState): void => {
        const id = deviceIdForDeployment(state, deployment)
        const isIdNew =
            id !== null && id !== deviceIdForDeployment(before, deployment)
        const isRefusalNew =
            isSecretRefused(deployment, state) &&
            !isSecretRefused(deployment, before)
        if (isIdNew || isRefusalNew) {
            runAfterSetback()
            return
        }
        // One that was refused has its run already.
        const isPendingNew =
            isPending(state, deployment) &&
            !isPending(before, deployment) &&
            !isSecretRefused(deployment, state)
        const isListNew =
            state.registeredAccounts !== before.registeredAccounts &&
            acceptedKeysOf(state, deployment) !==
                acceptedKeysOf(before, deployment)
        if (isPendingNew || isListNew) void run()
    }

    // A pending registration may be waiting for a secret that only a run heals.
    const retry = (isBack: boolean): void => {
        if (!isBack || isRunning) return
        if (isRunNeeded || isPending(useDeviceStore.getState(), deployment)) {
            void run()
        }
    }

    let wasOpen = gate.isOpen()
    const followGate = (): void => {
        const isOpen = gate.isOpen()
        const isOpened = isOpen && !wasOpen
        wasOpen = isOpen
        retry(isOpened)
    }

    const unsubscribes = [
        useDeviceStore.subscribe(followStore),
        onlineManager.subscribe(retry),
        focusManager.subscribe(retry),
        gate.subscribe(followGate),
    ]
    // At launch the registration goes first: its end starts the run, which then
    // knows the account list and whether the secret was refused.
    const state = useDeviceStore.getState()
    if (state.registeredAccounts[deployment] || isPending(state, deployment)) {
        void run()
    }
    return () => {
        isStopped = true
        clearTimeout(timer)
        unsubscribes.forEach(unsubscribe => unsubscribe())
    }
}

/**
 * Keeps the wallet's keys proven while `isActive`, which must wait for the
 * unlock. A closed `gate`, which must not be a new object each time, stops a run
 * before its next signature or request. `onProven` runs when the private lists may hold more than before.
 * Mount it once per window, beside the device registration.
 */
export const useDeviceProofSync = ({
    isActive,
    gate,
    onProven,
}: {
    isActive: boolean
    gate: ProofGate
    onProven: () => void
}): void => {
    const deployment = useWalletDeployment()
    const hasDevice = useDeploymentDeviceID(deployment) !== null
    const areProofsActive = useIsDeviceProofsActive(deployment)
    const onProvenRef = useRef(onProven)
    onProvenRef.current = onProven

    // A state that is already due is sent by the registration that starts with
    // this hook, or by its retry.
    useEffect(
        () =>
            useDeviceStore.subscribe((state, before) => {
                const now = state.secretRegistration[deployment]
                const previous = before.secretRegistration[deployment]
                if (now === previous) return
                if (now === 'due') {
                    state.requestRegistration()
                } else if (previous === 'due' && now === undefined) {
                    onProvenRef.current()
                }
            }),
        [deployment],
    )

    const isRunnable = isActive && hasDevice && areProofsActive
    useEffect(() => {
        if (!isRunnable) return
        return startProofRuns(deployment, gate, () => onProvenRef.current())
    }, [isRunnable, deployment, gate])
}
