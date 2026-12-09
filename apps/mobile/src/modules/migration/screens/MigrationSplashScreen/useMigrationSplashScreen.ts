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
    truncateAlgorandAddress,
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
    runMigration,
    useNeedsMigration,
    type MigrationRunResult,
} from '@perawallet/wallet-core-migrate'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'

const SUCCESS_DISMISS_DELAY_MS = 3000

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
    handleSkipPermanently: () => void
}

export const useMigrationSplashScreen = (): UseMigrationSplashScreenResult => {
    const scope = useSelectedScope(ALGORAND_CHAIN_ID)
    const importAccount = useImportAccount(scope)
    const { createHdWalletAccountForSeed } = useCreateAccount(scope)
    const { createHDWalletKey, hasSeedWithEntropy } = useKMS()
    const markAccountBackedUp = useMarkMnemonicBackupComplete()
    const { dismiss, setSkipped } = useNeedsMigration()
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
    const requestLockRef = useRef(requestLock)
    requestLockRef.current = requestLock

    const startedRef = useRef(false)

    useEffect(() => {
        if (startedRef.current) return
        startedRef.current = true

        let cancelled = false
        let successTimer: Nullable<ReturnType<typeof setTimeout>> = null

        const run = async () => {
            let result: MigrationRunResult
            try {
                result = await runMigration(getProvider().migration, {
                    chainId: ALGORAND_CHAIN_ID,
                    importAccount: importAccountRef.current,
                    createHdWalletAccount: createHdWalletAccountRef.current,
                    createHDWalletKey: createHDWalletKeyRef.current,
                    hasSeedWithEntropy: hasSeedWithEntropyRef.current,
                    markAccountBackedUp: markAccountBackedUpRef.current,
                })
            } catch (error) {
                logger.error('[Migration] splash run threw', { error })
                if (cancelled) return
                setFailedWallets([])
                setStatus('failure')
                return
            }

            if (cancelled) return

            if (result.completed) {
                setStatus('success')
                successTimer = setTimeout(() => {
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
        }

        void run()

        return () => {
            cancelled = true
            if (successTimer !== null) clearTimeout(successTimer)
        }
    }, [])

    const handleContinue = useCallback(() => {
        requestLockRef.current()
        dismissRef.current()
    }, [])

    const handleSkipPermanently = useCallback(() => {
        setSkippedRef.current()
        requestLockRef.current()
        dismissRef.current()
    }, [])

    return {
        status,
        failedWallets,
        handleContinue,
        handleSkipPermanently,
    }
}
