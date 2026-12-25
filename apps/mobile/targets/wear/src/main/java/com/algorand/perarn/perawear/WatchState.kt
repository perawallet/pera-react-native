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
package com.algorand.perarn.perawear

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

private val json = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
}

/**
 * Mirrors watchStateSchema in the app's watch module (protocol.ts). Every field after [version] has
 * a default, so an older watch still decodes a newer state.
 */
@Serializable
data class WatchState(
    val version: Int,
    /** Epoch milliseconds. */
    val updatedAt: Double = 0.0,
    val locale: String? = null,
    val network: Network? = null,
    val isPrivacyMode: Boolean = false,
    val strings: Map<String, String> = emptyMap(),
    val requests: List<Request> = emptyList(),
    /** The phone never read the shared-account requests, so an empty list isn't "all caught up". */
    val isRequestsIncomplete: Boolean = false,
    val portfolio: Portfolio? = null,
    val receive: List<ReceiveItem> = emptyList(),
    val favorites: List<Favorite>? = null,
) {
    @Serializable
    data class Network(val isMainnet: Boolean, val label: String)

    @Serializable
    data class Request(
        val id: String,
        val source: String,
        /** Epoch milliseconds. */
        val createdAt: Double,
        val title: String,
        val accountName: String? = null,
        val dappName: String? = null,
        val amount: String? = null,
        /** Null means the watch can't approve it: "Review on your phone". */
        val approval: Approval? = null,
    )

    @Serializable
    data class Approval(
        /** What the phone re-derives and compares before it signs. */
        val digest: String,
        val fromName: String,
        val fromAddress: String,
        val toName: String? = null,
        val toAddress: String,
        val fee: String,
    )

    @Serializable
    data class Change(val formatted: String, val percent: String, val isPositive: Boolean)

    @Serializable
    data class Portfolio(
        val total: String? = null,
        val totalAlgo: String? = null,
        val change: Change? = null,
        val accounts: List<Account> = emptyList(),
    )

    @Serializable
    data class Account(
        val name: String,
        /** The app's account-kind glyph id. */
        val glyph: String? = null,
        val value: String? = null,
        val totalAlgo: String? = null,
        val change: Change? = null,
    )

    @Serializable
    data class ReceiveItem(
        val qrKey: String,
        val qr: QrMatrix? = null,
        val name: String,
        val shortAddress: String,
    )

    @Serializable
    data class QrMatrix(
        /** Modules per side, quiet zone excluded. */
        val size: Int,
        /** Row-major bits, most significant first, 1 = dark; hex. */
        val modules: String,
    ) {
        /** Null when the hex is malformed or too short: no code beats one that can't scan. */
        fun darkModules(): BooleanArray? {
            // 177 is the largest QR version; the bound also keeps size * size from overflowing.
            if (size !in 1..177 || modules.length * 4 < size * size) return null
            val nibbles = modules.map { Character.digit(it, 16) }
            if (nibbles.any { it < 0 }) return null
            return BooleanArray(size * size) { nibbles[it / 4] shr (3 - it % 4) and 1 == 1 }
        }
    }

    @Serializable
    data class Favorite(
        val assetId: String,
        val name: String,
        val unitName: String,
        val price: String? = null,
        val isPriceAlertEnabled: Boolean = false,
        val canToggleAlert: Boolean = false,
    )

    /** A label the phone sent in the app's language; empty if this phone build doesn't send it. */
    fun text(key: String): String = strings[key].orEmpty()

    companion object {
        private const val SUPPORTED_VERSION = 1

        /** Null for "" (cleared), anything unreadable, and a version this build doesn't know. */
        fun decode(body: String): WatchState? = try {
            json.decodeFromString<WatchState>(body).takeIf { it.version == SUPPORTED_VERSION }
        } catch (_: IllegalArgumentException) {
            null
        }
    }
}

/** Mirrors watchActionSchema; the nulls are left out of the JSON. */
@Serializable
data class WatchAction(
    val type: String,
    val requestId: String? = null,
    val digest: String? = null,
    val assetId: String? = null,
    val isEnabled: Boolean? = null,
) {
    fun encode(): String = json.encodeToString(serializer(), this)
}

@Serializable
private data class Reply(val outcome: String)

/** What the watch tells the user after an approve or a reject; [key] is its label in the state. */
enum class OutcomeMessage(val key: String) {
    APPROVED("approved"),
    REJECTED("rejected"),
    FAILED("failed"),
    CHANGED("changed"),
    OPEN_PHONE("openPhone");

    /** The request is settled, so it can't be answered again. */
    val isSettled: Boolean get() = this == APPROVED || this == REJECTED

    companion object {
        /**
         * Only an approve answered `done` and a reject answered `rejected` settle a request. No
         * reply, an unknown one or any other pairing asks for the phone rather than claim a result.
         */
        fun of(reply: String?, isApprove: Boolean): OutcomeMessage = when (outcomeOf(reply)) {
            "done" -> if (isApprove) APPROVED else OPEN_PHONE
            "rejected" -> if (isApprove) OPEN_PHONE else REJECTED
            "failed" -> FAILED
            "changed" -> CHANGED
            else -> OPEN_PHONE
        }
    }
}

fun outcomeOf(reply: String?): String? = try {
    reply?.let { json.decodeFromString<Reply>(it).outcome }
} catch (_: IllegalArgumentException) {
    null
}
