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
package com.algorand.perarn.migration.bridge

import android.database.sqlite.SQLiteAccessPermException
import android.database.sqlite.SQLiteCantOpenDatabaseException
import android.database.sqlite.SQLiteDatabaseCorruptException
import android.database.sqlite.SQLiteDatabaseLockedException
import android.database.sqlite.SQLiteDiskIOException
import android.database.sqlite.SQLiteException
import android.database.sqlite.SQLiteFullException
import android.database.sqlite.SQLiteOutOfMemoryException
import android.database.sqlite.SQLiteReadOnlyDatabaseException
import android.database.sqlite.SQLiteTableLockedException
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.UserNotAuthenticatedException
import android.util.Base64
import android.util.Log
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import java.io.IOException
import java.security.GeneralSecurityException
import java.security.KeyStoreException

internal object Base64Util {
    fun encode(bytes: ByteArray): String = Base64.encodeToString(bytes, Base64.NO_WRAP)
}

/** The reasons a read can fail, as the strings of the shared `ReadFailureReason`. Never carries a value or a message. */
internal enum class BridgeReadFailure(val wire: String) {
    LOCKED("locked"),
    CORRUPT("corrupt"),
    UNDECRYPTABLE("undecryptable"),
    UNAVAILABLE("unavailable"),
    UNKNOWN("unknown"),
    ;

    companion object {
        fun forThrowable(t: Throwable): BridgeReadFailure = when (t) {
            is UserNotAuthenticatedException -> LOCKED
            is KeyPermanentlyInvalidatedException -> UNDECRYPTABLE
            is KeyStoreException -> UNAVAILABLE
            is GeneralSecurityException -> UNDECRYPTABLE
            is SQLiteDatabaseCorruptException -> CORRUPT
            is SQLiteCantOpenDatabaseException,
            is SQLiteDiskIOException,
            is SQLiteDatabaseLockedException,
            is SQLiteTableLockedException,
            is SQLiteAccessPermException,
            is SQLiteReadOnlyDatabaseException,
            is SQLiteFullException,
            is SQLiteOutOfMemoryException,
            -> UNAVAILABLE
            is SQLiteException -> CORRUPT
            is IOException -> UNAVAILABLE
            else -> UNKNOWN
        }
    }
}

/** The outcome of one read of Pera 6 data. `Absent` is only for data that was checked and is not there. */
internal sealed interface LegacyRead<out T> {
    data class Read<out T>(val value: T) : LegacyRead<T>

    data object Absent : LegacyRead<Nothing>

    data class Failed(val reason: BridgeReadFailure) : LegacyRead<Nothing>
}

internal inline fun <T, R> LegacyRead<T>.map(transform: (T) -> R): LegacyRead<R> = when (this) {
    is LegacyRead.Read -> LegacyRead.Read(transform(value))
    is LegacyRead.Absent -> LegacyRead.Absent
    is LegacyRead.Failed -> LegacyRead.Failed(reason)
}

internal inline fun <T, R> LegacyRead<T>.flatMap(transform: (T) -> LegacyRead<R>): LegacyRead<R> = when (this) {
    is LegacyRead.Read -> transform(value)
    is LegacyRead.Absent -> LegacyRead.Absent
    is LegacyRead.Failed -> LegacyRead.Failed(reason)
}

internal fun <T> LegacyRead<T>.valueOrNull(): T? = (this as? LegacyRead.Read)?.value

/** The first failure wins; all `Absent` is `Absent`; otherwise the collection was read and holds `count` entries. */
internal fun combineCount(sources: List<LegacyRead<*>>, count: Int): LegacyRead<Int> {
    sources.filterIsInstance<LegacyRead.Failed>().firstOrNull()?.let { return it }
    if (sources.all { it is LegacyRead.Absent }) return LegacyRead.Absent
    return LegacyRead.Read(count)
}

/** A database whose file opened is still `failed` when a table read from it failed. */
internal fun combineDatabaseRead(open: LegacyRead<Int>, tableReads: List<LegacyRead<*>>): LegacyRead<Int> {
    if (open !is LegacyRead.Read) return open
    return tableReads.filterIsInstance<LegacyRead.Failed>().firstOrNull() ?: open
}

/** Names the place and the reason only: never a value, a key, an exception message or a `Throwable`. */
internal object LegacyReadLog {
    fun failed(place: String, reason: BridgeReadFailure, cause: Throwable? = null) {
        Log.w(
            LegacyMigrationConstants.LOG_TAG,
            "read failed: $place reason=${reason.wire} cause=${cause?.javaClass?.simpleName ?: "none"}",
        )
    }
}

internal fun failedRead(place: String, cause: Throwable): LegacyRead.Failed {
    val reason = BridgeReadFailure.forThrowable(cause)
    LegacyReadLog.failed(place, reason, cause)
    return LegacyRead.Failed(reason)
}

internal fun failedRead(place: String, reason: BridgeReadFailure): LegacyRead.Failed {
    LegacyReadLog.failed(place, reason)
    return LegacyRead.Failed(reason)
}

internal inline fun <T> guardedRead(place: String, block: () -> LegacyRead<T>): LegacyRead<T> = try {
    block()
} catch (e: Exception) {
    failedRead(place, e)
}

/** The maps `parseBridgedRead` decodes; see `docs/MIGRATIONS.md` Wire shape. */
internal fun <T> LegacyRead<T>.toBridgeMap(putValue: WritableMap.(key: String, value: T) -> Unit): WritableMap {
    val map = Arguments.createMap()
    when (this) {
        is LegacyRead.Read -> {
            map.putString("status", "read")
            map.putValue("value", value)
        }
        is LegacyRead.Absent -> map.putString("status", "absent")
        is LegacyRead.Failed -> {
            map.putString("status", "failed")
            map.putString("reason", reason.wire)
        }
    }
    return map
}

internal fun WritableMap.putBytesRead(key: String, read: LegacyRead<ByteArray>) {
    putMap(key, read.toBridgeMap { k, bytes -> putString(k, Base64Util.encode(bytes)) })
}

internal fun WritableMap.putCountRead(key: String, read: LegacyRead<Int>) {
    putMap(key, read.toBridgeMap { k, count -> putInt(k, count) })
}

internal fun LegacyRead<ByteArray>.zero() {
    if (this is LegacyRead.Read) value.fill(0)
}

internal fun WritableMap.putStringOrNull(key: String, value: String?) {
    if (value == null) putNull(key) else putString(key, value)
}

internal fun WritableMap.putBoolOrNull(key: String, value: Boolean?) {
    if (value == null) putNull(key) else putBoolean(key, value)
}

internal fun WritableMap.putIntOrNull(key: String, value: Int?) {
    if (value == null) putNull(key) else putInt(key, value)
}

internal fun WritableMap.putDoubleOrNull(key: String, value: Double?) {
    if (value == null) putNull(key) else putDouble(key, value)
}

internal fun WritableMap.putLongStringOrNull(key: String, value: Long?, sentinel: Long? = null) {
    if (value == null || (sentinel != null && value == sentinel)) {
        putNull(key)
    } else {
        putString(key, value.toString())
    }
}
