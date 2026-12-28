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
package com.algorand.perarn.perawatch

import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * Hands the watch's actions to JS and holds each reply until JS answers. Every action is answered
 * exactly once: by JS, or with "open the phone" when JS isn't running or takes too long.
 */
class WatchActions(private val schedule: (delayMs: Long, work: () -> Unit) -> Unit) {
    fun interface Handler {
        fun onAction(actionId: String, body: String, receivedAt: Long)
    }

    private class Attached(val owner: Any, val handler: Handler)

    @Volatile
    private var attached: Attached? = null
    private val replies = ConcurrentHashMap<String, (String) -> Unit>()

    @Synchronized
    fun attach(owner: Any, handler: Handler) {
        attached = Attached(owner, handler)
    }

    /** Ignored unless [owner] attached last: after a JS reload the old module can stop late. */
    @Synchronized
    fun detach(owner: Any) {
        if (attached?.owner === owner) attached = null
    }

    /** [receivedAt] is unix ms on arrival, where JS starts counting its own, shorter budget. */
    fun receive(body: String, receivedAt: Long, reply: (String) -> Unit) {
        // Unlike iOS, nothing here starts JS: a process woken for this message has no React
        // instance until the user opens Pera, so holding the action would only delay the answer.
        val handler = attached?.handler ?: return reply(OPEN_PHONE)
        val actionId = UUID.randomUUID().toString()
        replies[actionId] = reply
        schedule(WatchLink.REPLY_TIMEOUT_MS) { respond(actionId, OPEN_PHONE) }
        try {
            handler.onAction(actionId, body, receivedAt)
        } catch (_: Exception) {
            // The React instance went away under us, so JS never saw it.
            respond(actionId, OPEN_PHONE)
        }
    }

    /** Does nothing for an action already answered. */
    fun respond(actionId: String, body: String) {
        replies.remove(actionId)?.invoke(body)
    }

    companion object {
        const val OPEN_PHONE = """{"outcome":"openPhone"}"""
    }
}
