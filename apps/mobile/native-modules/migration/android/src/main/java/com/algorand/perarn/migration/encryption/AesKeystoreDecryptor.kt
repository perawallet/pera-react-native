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
package com.algorand.perarn.migration.encryption

import android.security.keystore.KeyProperties
import com.algorand.perarn.migration.bridge.BridgeReadFailure
import com.algorand.perarn.migration.bridge.LegacyRead
import com.algorand.perarn.migration.bridge.failedRead
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

// Decrypts legacy AES/GCM DB blobs. Prefers StrongBox alias. Blob layout: [12B IV][ciphertext + 16B GCM tag].
internal class AesKeystoreDecryptor {

    // Absent means neither alias exists, which only matters once something encrypted under it is read.
    private val key: LegacyRead<SecretKey> by lazy { loadKey() }

    private fun loadKey(): LegacyRead<SecretKey> {
        return try {
            val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
            val alias = when {
                keyStore.containsAlias(STRONG_BOX_ALIAS) -> STRONG_BOX_ALIAS
                keyStore.containsAlias(KEY_ALIAS) -> KEY_ALIAS
                else -> return LegacyRead.Absent
            }
            val loaded = keyStore.getKey(alias, null)
            if (loaded is SecretKey) {
                LegacyRead.Read(loaded)
            } else {
                failedRead(PLACE_KEY, BridgeReadFailure.UNDECRYPTABLE)
            }
        } catch (e: Exception) {
            failedRead(PLACE_KEY, e)
        }
    }

    /** `Absent` for a NULL column; a blob that cannot be decrypted is `Failed` with the reason, never a missing key. */
    fun decrypt(blob: ByteArray?, place: String): LegacyRead<ByteArray> {
        if (blob == null) return LegacyRead.Absent
        if (blob.size <= GCM_IV_LENGTH) return failedRead(place, BridgeReadFailure.CORRUPT)
        val secret = when (val loaded = key) {
            is LegacyRead.Read -> loaded.value
            is LegacyRead.Absent -> return failedRead(place, BridgeReadFailure.UNDECRYPTABLE)
            is LegacyRead.Failed -> return failedRead(place, loaded.reason)
        }
        return try {
            val iv = blob.copyOfRange(0, GCM_IV_LENGTH)
            val cipherData = blob.copyOfRange(GCM_IV_LENGTH, blob.size)
            val cipher = Cipher.getInstance(AES_MODE)
            cipher.init(Cipher.DECRYPT_MODE, secret, GCMParameterSpec(GCM_TAG_BITS, iv))
            LegacyRead.Read(cipher.doFinal(cipherData))
        } catch (e: Exception) {
            failedRead(place, e)
        }
    }

    private companion object {
        const val ANDROID_KEYSTORE = "AndroidKeyStore"
        const val KEY_ALIAS = "PeraAESKey"
        const val STRONG_BOX_ALIAS = "${KEY_ALIAS}_strongbox"
        const val AES_MODE = "AES/${KeyProperties.BLOCK_MODE_GCM}/${KeyProperties.ENCRYPTION_PADDING_NONE}"
        const val GCM_IV_LENGTH = 12
        const val GCM_TAG_BITS = 128
        const val PLACE_KEY = "keystore aes key"
    }
}
