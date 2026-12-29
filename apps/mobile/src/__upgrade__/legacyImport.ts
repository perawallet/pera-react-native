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

// The Pera 6 launch: the app's own gate, import and wipe hooks, without the
// screens around them.

import { renderHook, waitFor } from '@testing-library/react'
import { useNeedsMigration } from '@perawallet/wallet-core-migrate'
import { useSecurityStore } from '@perawallet/wallet-core-security'
import {
    MIGRATION_SPLASH_TIMEOUT_MS,
    useMigrationSplashScreen,
} from '../modules/migration/screens/MigrationSplashScreen/useMigrationSplashScreen'
import { useLegacyDataWipe } from '../modules/migration/shell'
import { probe } from './faults/probe'
import { replayWrapper } from './signing'
import { legacyState } from './standIns/legacyMigration'

const STEP_TIMEOUT_MS = 30_000
// Past the splash's own deadline, so that its failure is what ends the wait.
const IMPORT_TIMEOUT_MS = MIGRATION_SPLASH_TIMEOUT_MS + STEP_TIMEOUT_MS

const until = (
    isDone: () => boolean,
    failure: string,
    timeout: number = STEP_TIMEOUT_MS,
): Promise<void> =>
    waitFor(
        () => {
            if (!isDone()) throw new Error(failure)
        },
        { timeout },
    )

// Gated as `RootComponent` gates them; a change there has to follow here.
const useMigrationGate = () => {
    const { isChecking, needsMigration } = useNeedsMigration()
    useLegacyDataWipe({
        isEnabled: !(isChecking || needsMigration),
        delayMs: 0,
    })
    return { isChecking, needsMigration }
}

export const runLegacyImport = async (): Promise<void> => {
    const hadStore = legacyState() !== undefined
    const gate = renderHook(useMigrationGate, { wrapper: replayWrapper })
    await until(
        () => !gate.result.current.isChecking,
        'the migration gate is still checking',
    )

    if (gate.result.current.needsMigration) {
        const splash = renderHook(useMigrationSplashScreen, {
            wrapper: replayWrapper,
        })
        await until(
            () => splash.result.current.status !== 'running',
            'the Pera 6 import is still running',
            IMPORT_TIMEOUT_MS,
        )
        // The stored state says what a failed import lost.
        if (splash.result.current.status === 'failure') return
        await until(
            () => !gate.result.current.needsMigration,
            'the migration splash did not dismiss',
        )
        splash.unmount()
    }

    // What the lock guard does on a device with no PIN. The wipe waits for it.
    useSecurityStore.getState().setAppLockActive(false)
    if (!hadStore) return
    await until(
        () =>
            probe
                .output()
                .events.some(
                    event =>
                        event.mechanism === 'legacy-wipe' &&
                        event.operation === 'run',
                ),
        'the Pera 6 wipe did not run',
    )
}
