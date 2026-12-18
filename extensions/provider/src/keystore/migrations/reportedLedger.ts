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

import type { MigrationLedger } from '@algorandfoundation/provider-migrations'
import { reportMigrationOutcome } from '@perawallet/wallet-core-shared'
import { keystoreRevisionId } from './moduleIds'

const reportLedgerWriteFailed = (module: string, revisionId: number): void => {
    reportMigrationOutcome({
        mechanism: 'keystore',
        migrationId: keystoreRevisionId(module, revisionId),
        operation: 'run',
        outcome: 'deferred',
        reason: 'write-failed',
    })
}

/**
 * A revision's `applied` is reported from inside its `up`, before the runner
 * commits it here. When the commit fails the revision re-runs next launch, so
 * the last event for it has to say it was deferred.
 */
export const withReportedLedgerWrites = (
    ledger: MigrationLedger,
): MigrationLedger => ({
    read: () => ledger.read(),
    write: async (module, revision) => {
        try {
            await ledger.write(module, revision)
        } catch (error) {
            try {
                reportLedgerWriteFailed(module, revision.id)
            } catch {
                // allow-swallow: reporting must never replace the ledger error the runner halts on
            }
            throw error
        }
    },
})
