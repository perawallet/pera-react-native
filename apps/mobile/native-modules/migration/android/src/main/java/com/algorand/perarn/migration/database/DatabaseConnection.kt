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
import android.database.Cursor
import android.database.DatabaseErrorHandler
import android.database.sqlite.SQLiteDatabase
import com.algorand.perarn.migration.bridge.LegacyRead
import com.algorand.perarn.migration.bridge.failedRead
import com.algorand.perarn.migration.bridge.flatMap

/**
 * The default handler deletes a database file that SQLite reports as corrupt, even on a read-only open,
 * and a deleted database reads as a fresh install. Every open of Pera 6 data passes this instead.
 */
internal val LegacyDatabaseErrorHandler: DatabaseErrorHandler = DatabaseErrorHandler { }

/** Rows `mapRow` returned `null` for are counted in `skipped`, never silently dropped. */
internal data class ReadRows<out Row>(val rows: List<Row>, val skipped: Int)

internal inline fun <T> Context.openLegacyDatabaseReadOnly(
    dbName: String,
    block: (SQLiteDatabase) -> LegacyRead<T>,
): LegacyRead<T> {
    val file = getDatabasePath(dbName)
    if (!file.exists()) return LegacyRead.Absent
    return try {
        SQLiteDatabase
            .openDatabase(file.absolutePath, null, SQLiteDatabase.OPEN_READONLY, LegacyDatabaseErrorHandler)
            .use { db -> block(db) }
    } catch (e: Exception) {
        failedRead(dbName, e)
    }
}

internal inline fun <T> openLegacyDatabaseReadOnly(
    coordinator: SchemaMigrationCoordinator,
    plan: MigrationPlan,
    block: (SQLiteDatabase) -> LegacyRead<T>,
): LegacyRead<T> {
    val replay = coordinator.resolve(plan)
    val path = replay.readPath ?: return replay.toSchemaRead().flatMap<Int, T> { LegacyRead.Absent }
    return try {
        SQLiteDatabase
            .openDatabase(path, null, SQLiteDatabase.OPEN_READONLY, LegacyDatabaseErrorHandler)
            .use { db -> block(db) }
    } catch (e: Exception) {
        failedRead(plan.dbName, e)
    }
}

internal fun SQLiteDatabase.hasTable(name: String): Boolean =
    rawQuery("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", arrayOf(name)).use { it.moveToFirst() }

/** `Absent` when `table` does not exist; a query that throws (a missing column included) fails the caller's open. */
internal inline fun <Row : Any> SQLiteDatabase.readRows(
    table: String,
    sql: String,
    args: Array<String>? = null,
    mapRow: (Cursor) -> Row?,
): LegacyRead<ReadRows<Row>> {
    if (!hasTable(table)) return LegacyRead.Absent
    val rows = ArrayList<Row>()
    var skipped = 0
    rawQuery(sql, args).use { cursor ->
        while (cursor.moveToNext()) {
            val row = mapRow(cursor)
            if (row == null) skipped += 1 else rows += row
        }
    }
    return LegacyRead.Read(ReadRows(rows, skipped))
}

internal fun Cursor.optString(column: String): String? {
    val idx = getColumnIndex(column)
    if (idx < 0 || isNull(idx)) return null
    return getString(idx).takeIf { it.isNotEmpty() }
}

internal fun Cursor.optInt(column: String): Int? {
    val idx = getColumnIndex(column)
    if (idx < 0 || isNull(idx)) return null
    return getInt(idx)
}

internal fun Cursor.optLong(column: String): Long? {
    val idx = getColumnIndex(column)
    if (idx < 0 || isNull(idx)) return null
    return getLong(idx)
}

internal fun Cursor.optBlob(column: String): ByteArray? {
    val idx = getColumnIndex(column)
    if (idx < 0 || isNull(idx)) return null
    return getBlob(idx)
}
