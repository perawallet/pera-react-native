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
package com.algorand.perarn.migration.sharedprefs

import android.content.SharedPreferences
import com.algorand.perarn.migration.bridge.LegacyRead
import com.algorand.perarn.migration.bridge.map
import com.algorand.perarn.migration.bridge.putBytesRead
import com.algorand.perarn.migration.bridge.zero
import com.algorand.perarn.migration.encryption.TinkAeadProvider
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.WritableMap
import com.google.crypto.tink.Aead

private val LEGACY_LIST_PIN_RE = Regex("""^\[\s*\d+(?:\s*,\s*\d+)*\s*]$""")

internal class AuthReader(
    private val prefs: SharedPreferences,
    private val aead: Lazy<LegacyRead<Aead>>,
) {

    fun build(): WritableMap {
        val auth = Arguments.createMap()
        val pin = readPin()
        auth.putBytesRead("pin", pin)
        pin.zero()
        return auth
    }

    // Legacy PIN was serialized as a Kotlin List<Int>.toString() ("[1, 2, 3]") before encryption; reduce to digit string.
    private fun normalizeLegacyPinString(raw: String): String {
        val trimmed = raw.trim()
        if (!LEGACY_LIST_PIN_RE.matches(trimmed)) return raw
        return trimmed
            .substring(1, trimmed.length - 1)
            .split(',')
            .joinToString(separator = "") { it.trim() }
    }

    private fun readPin(): LegacyRead<ByteArray> =
        TinkAeadProvider.decryptPref(prefs, KEY_ENCRYPTED_PIN, aead).map { plaintext ->
            val pin = try {
                normalizeLegacyPinString(String(plaintext, Charsets.UTF_8))
            } finally {
                plaintext.fill(0)
            }
            pin.toByteArray(Charsets.UTF_8)
        }

    private companion object {
        const val KEY_ENCRYPTED_PIN = "encrypted_pin"
    }
}
