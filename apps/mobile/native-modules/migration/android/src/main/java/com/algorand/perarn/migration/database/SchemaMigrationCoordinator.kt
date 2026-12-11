/*
 * Copyright 2022-2026 Pera Wallet, LDA
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License
 */
package com.algorand.perarn.migration.database

import android.content.Context
import com.algorand.perarn.migration.bridge.LegacyRead
import com.algorand.perarn.migration.bridge.LegacyReadLog

internal class SchemaMigrationCoordinator(private val context: Context) {

    private val results = mutableMapOf<String, ReplayResult>()

    fun resolve(plan: MigrationPlan): ReplayResult =
        results.getOrPut(plan.dbName) { SchemaMigrationReplay.run(context, plan).also { logIfFailed(plan.dbName, it) } }

    private fun logIfFailed(dbName: String, result: ReplayResult) {
        val read = result.toSchemaRead()
        if (read is LegacyRead.Failed) {
            LegacyReadLog.failed(dbName, read.reason, (result as? ReplayResult.Failed)?.cause)
        }
    }

    fun snapshot(): Map<String, ReplayResult> = results.toMap()

    fun cleanup() {
        SchemaMigrationReplay.cleanupAll(context)
    }
}
