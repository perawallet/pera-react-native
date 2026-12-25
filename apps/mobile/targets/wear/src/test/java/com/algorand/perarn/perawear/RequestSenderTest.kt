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

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class RequestSenderTest {
    private val sent = mutableListOf<WatchAction>()
    private var reply = CompletableDeferred<String?>()

    private fun TestScope.sender() = RequestSender(backgroundScope) { action ->
        sent += action
        reply.await()
    }

    private fun answer(outcome: String) = reply.complete("""{"outcome":"$outcome"}""")

    @Test
    fun `sends a request once while its answer is pending`() = runTest {
        val sender = sender()
        sender.approve("a", "digest")
        sender.approve("a", "digest")
        sender.reject("a")
        runCurrent()

        assertEquals(listOf(WatchAction("approve", requestId = "a", digest = "digest")), sent)
        assertEquals(RequestPhase.Sending, sender.phases.value["a"])
    }

    @Test
    fun `a settled request can't be answered again until its answer expires`() = runTest {
        val sender = sender()
        sender.approve("a", "digest")
        answer("done")
        runCurrent()
        sender.dismissFailure("a")
        sender.reject("a")
        runCurrent()

        assertEquals(RequestPhase.Finished(OutcomeMessage.APPROVED), sender.phases.value["a"])
        assertEquals(1, sent.size)

        advanceTimeBy(60_001)
        assertNull(sender.phases.value["a"])
    }

    @Test
    fun `a failed answer can be dismissed and tried again`() = runTest {
        val sender = sender()
        sender.reject("a")
        answer("failed")
        runCurrent()
        assertEquals(RequestPhase.Finished(OutcomeMessage.FAILED), sender.phases.value["a"])

        sender.dismissFailure("a")
        assertNull(sender.phases.value["a"])
        sender.reject("a")
        runCurrent()
        assertEquals(2, sent.size)
    }
}
