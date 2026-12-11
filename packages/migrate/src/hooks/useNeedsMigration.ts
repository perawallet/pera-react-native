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
import { logger } from '@perawallet/wallet-core-shared'
import {
    RemoteConfigKeys,
    useRemoteConfigBooleanValue,
} from '@perawallet/wallet-core-remote-config'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { hasPendingLegacyImport } from '../migrate/stepVersions'
import { reportLegacyImportGateDecision } from '../migrate/reportLegacyImportGateDecision'
import { useMigrationGateStore } from '../store'

export type UseNeedsMigrationResult = {
    isChecking: boolean
    needsMigration: boolean
    dismiss: () => void
    setSkipped: () => void
    markStarted: () => void
}

export const useNeedsMigration = (): UseNeedsMigrationResult => {
    const isMigrationFeatureEnabled = useRemoteConfigBooleanValue(
        RemoteConfigKeys.pera_7_migration,
        false,
    )

    // A dep, not just a read: `resetState()` and `requestImport()` set this back
    // to true under mounted subscribers, and that is what re-runs the check.
    const isChecking = useMigrationGateStore(state => state.isChecking)
    const needsMigration = useMigrationGateStore(state => state.needsMigration)
    const dismissed = useMigrationGateStore(state => state.dismissed)
    const dismiss = useMigrationGateStore(state => state.dismiss)
    const setSkipped = useMigrationGateStore(state => state.setSkipped)
    const markStarted = useMigrationGateStore(state => state.markStarted)

    useEffect(() => {
        const store = useMigrationGateStore.getState()
        if (store.hasStarted || store.isCheckInFlight) return
        const isDecisionOwed =
            store.isChecking ||
            (store.isWaitingOnFlag && isMigrationFeatureEnabled)
        if (!isDecisionOwed) return

        if (store.skipped) {
            logger.debug(
                '[Migration] gate skipped (user opted out via "do not show again")',
            )
            reportLegacyImportGateDecision('skipped')
            store.setStatus({ needsMigration: false })
            return
        }

        if (!isMigrationFeatureEnabled) {
            logger.debug(
                '[Migration] gate waiting (pera_7_migration flag disabled)',
            )
            reportLegacyImportGateDecision('flag-off')
            store.waitForFlag()
            return
        }

        // Synchronously claim the check so concurrent subscribers don't
        // double-fire the platform call.
        store.beginCheck()
        hasPendingLegacyImport(getProvider().migration)
            .then(isImportOwed => {
                if (isImportOwed) reportLegacyImportGateDecision('shown')
                useMigrationGateStore
                    .getState()
                    .setStatus({ needsMigration: isImportOwed })
            })
            .catch(error => {
                // allow-swallow: reported as `check-failed`, and the check runs again next launch
                logger.error('[Migration] gate check failed', { error })
                reportLegacyImportGateDecision('check-failed')
                useMigrationGateStore
                    .getState()
                    .setStatus({ needsMigration: false })
            })
    }, [isMigrationFeatureEnabled, isChecking])

    return {
        isChecking,
        needsMigration: needsMigration && !dismissed,
        dismiss,
        setSkipped,
        markStarted,
    }
}
