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

import { useCallback, useEffect, useRef, useState } from 'react'
import {
    logger,
    timeoutErrorOf,
    truncateAlgorandAddress,
    withTimeout,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import {
    useCreateAccount,
    useImportAccount,
} from '@perawallet/wallet-core-accounts'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import { useKMS } from '@perawallet/wallet-core-kms'
import { useMarkMnemonicBackupComplete } from '@perawallet/wallet-core-backup'
import { useSecurityStore } from '@perawallet/wallet-core-security'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    reportLegacyImportGateDecision,
    runMigration,
    useNeedsMigration,
    type MigrationRunResult,
} from '@perawallet/wallet-core-migrate'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'

const SUCCESS_DISMISS_DELAY_MS = 3000

// Well above a large import, so only a hung native read reaches it.
export const MIGRATION_SPLASH_TIMEOUT_MS = 120_000

export type MigrationSplashStatus = 'running' | 'success' | 'failure'

export type MigrationSplashFailedWallet = {
    address: string
    displayName: string
}

export type UseMigrationSplashScreenResult = {
    status: MigrationSplashStatus
    /** Wallets the import could not carry over; empty when the run failed for another reason. */
    failedWallets: MigrationSplashFailedWallet[]
    handleContinue: () => void
    handleRetry: () => void
    handleSkip: () => void
}

export const useMigrationSplashScreen = (): UseMigrationSplashScreenResult => {
    const scope = useSelectedScope(ALGORAND_CHAIN_ID)
    const importAccount = useImportAccount(scope)
    const { createHdWalletAccountForSeed } = useCreateAccount(scope)
    const { createHDWalletKey, hasSeedWithEntropy } = useKMS()
    const markAccountBackedUp = useMarkMnemonicBackupComplete()
    const { dismiss, setSkipped, markStarted } = useNeedsMigration()
    const requestLock = useSecurityStore(state => state.requestLock)

    const [status, setStatus] = useState<MigrationSplashStatus>('running')
    const [failedWallets, setFailedWallets] = useState<
        MigrationSplashFailedWallet[]
    >([])

    const importAccountRef = useRef(importAccount)
    importAccountRef.current = importAccount
    const createHdWalletAccountRef = useRef(createHdWalletAccountForSeed)
    createHdWalletAccountRef.current = createHdWalletAccountForSeed
    const createHDWalletKeyRef = useRef(createHDWalletKey)
    createHDWalletKeyRef.current = createHDWalletKey
    const hasSeedWithEntropyRef = useRef(hasSeedWithEntropy)
    hasSeedWithEntropyRef.current = hasSeedWithEntropy
    const markAccountBackedUpRef = useRef(markAccountBackedUp)
    markAccountBackedUpRef.current = markAccountBackedUp
    const dismissRef = useRef(dismiss)
    dismissRef.current = dismiss
    const setSkippedRef = useRef(setSkipped)
    setSkippedRef.current = setSkipped
    const markStartedRef = useRef(markStarted)
    markStartedRef.current = markStarted
    const requestLockRef = useRef(requestLock)
    requestLockRef.current = requestLock

    const startedRef = useRef(false)
    const isUnmountedRef = useRef(false)
    const isAttemptRunningRef = useRef(false)
    const successTimerRef =
        useRef<Nullable<ReturnType<typeof setTimeout>>>(null)
    // A run that outlives its deadline keeps going, so a retry awaits it
    // instead of starting a second one over the same Pera 6 data.
    const inFlightRunRef = useRef<Nullable<Promise<MigrationRunResult>>>(null)

    const startRun = useCallback((): Promise<MigrationRunResult> => {
        const run = runMigration(getProvider().migration, {
            chainId: ALGORAND_CHAIN_ID,
            importAccount: importAccountRef.current,
            createHdWalletAccount: createHdWalletAccountRef.current,
            createHDWalletKey: createHDWalletKeyRef.current,
            hasSeedWithEntropy: hasSeedWithEntropyRef.current,
            markAccountBackedUp: markAccountBackedUpRef.current,
        }).finally(() => {
            if (inFlightRunRef.current === run) inFlightRunRef.current = null
        })
        inFlightRunRef.current = run
        return run
    }, [])

    const attempt = useCallback(async () => {
        if (isAttemptRunningRef.current) return
        isAttemptRunningRef.current = true
        setFailedWallets([])
        setStatus('running')

        const deadline = timeoutErrorOf(
            'legacy import',
            MIGRATION_SPLASH_TIMEOUT_MS,
        )
        let result: MigrationRunResult
        try {
            result = await withTimeout(
                inFlightRunRef.current ?? startRun(),
                MIGRATION_SPLASH_TIMEOUT_MS,
                'legacy import',
                () => deadline,
            )
        } catch (error) {
            isAttemptRunningRef.current = false
            if (isUnmountedRef.current) return
            if (error === deadline) {
                logger.error('[Migration] splash run timed out')
                reportLegacyImportGateDecision('timed-out')
            } else {
                logger.error('[Migration] splash run threw', { error })
            }
            setFailedWallets([])
            setStatus('failure')
            return
        }
        isAttemptRunningRef.current = false

        if (isUnmountedRef.current) return

        if (result.completed) {
            setStatus('success')
            successTimerRef.current = setTimeout(() => {
                requestLockRef.current()
                dismissRef.current()
            }, SUCCESS_DISMISS_DELAY_MS)
            return
        }

        setFailedWallets(
            (result.accounts?.failed ?? []).map(failure => ({
                address: failure.address,
                displayName:
                    failure.name.trim() ||
                    truncateAlgorandAddress(failure.address),
            })),
        )
        setStatus('failure')
    }, [startRun])

    useEffect(() => {
        isUnmountedRef.current = false
        if (!startedRef.current) {
            startedRef.current = true
            markStartedRef.current()
            void attempt()
        }

        return () => {
            isUnmountedRef.current = true
            if (successTimerRef.current !== null) {
                clearTimeout(successTimerRef.current)
            }
        }
    }, [attempt])

    const handleRetry = useCallback(() => {
        void attempt()
    }, [attempt])

    const handleContinue = useCallback(() => {
        requestLockRef.current()
        dismissRef.current()
    }, [])

    const handleSkip = useCallback(() => {
        setSkippedRef.current()
        requestLockRef.current()
        dismissRef.current()
    }, [])

    return {
        status,
        failedWallets,
        handleContinue,
        handleRetry,
        handleSkip,
    }
}
