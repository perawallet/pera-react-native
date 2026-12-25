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

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WatchActionsTest {
    private val timers = mutableListOf<() -> Unit>()
    private val actions = WatchActions { _, work -> timers += work }
    private val replies = mutableListOf<String>()
    private val received = mutableListOf<Triple<String, String, Long>>()
    private val record = WatchActions.Handler { id, body, at -> received += Triple(id, body, at) }

    @Test
    fun `asks for the phone at once when JS isn't running`() {
        actions.receive("{}", 1) { replies += it }

        assertEquals(listOf(WatchActions.OPEN_PHONE), replies)
        assertTrue(timers.isEmpty())
    }

    @Test
    fun `passes the action on and answers it once`() {
        actions.attach(this, record)
        actions.receive("body", 42) { replies += it }

        val (id, body, receivedAt) = received.single()
        assertEquals("body", body)
        assertEquals(42L, receivedAt)

        actions.respond(id, "done")
        actions.respond(id, "again")
        timers.single()()
        assertEquals(listOf("done"), replies)
    }

    @Test
    fun `a late answer can't replace the timeout's`() {
        actions.attach(this, record)
        actions.receive("body", 0) { replies += it }

        timers.single()()
        actions.respond(received.single().first, "done")

        assertEquals(listOf(WatchActions.OPEN_PHONE), replies)
    }

    @Test
    fun `asks for the phone when JS can't be reached`() {
        actions.attach(this) { _, _, _ -> error("no React instance") }
        actions.receive("body", 0) { replies += it }

        assertEquals(listOf(WatchActions.OPEN_PHONE), replies)
    }

    @Test
    fun `an old module stopping late leaves the new one attached`() {
        val old = Any()
        actions.attach(old, record)
        actions.attach(this, record)
        actions.detach(old)
        actions.receive("body", 0) { replies += it }

        assertEquals(1, received.size)
    }
}
