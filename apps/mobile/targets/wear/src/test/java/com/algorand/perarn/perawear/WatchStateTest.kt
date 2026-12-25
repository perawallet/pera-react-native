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

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class WatchStateTest {
    private val fixture = javaClass.getResource("/watch-state.json")!!.readText()

    @Test
    fun `decodes the state the phone's tests validate`() {
        val state = WatchState.decode(fixture)!!

        assertEquals(listOf("multisig:sr-1", "dapp:wc-42"), state.requests.map { it.id })
        assertEquals("TEAMT...ABCD1", state.requests[0].approval!!.fromAddress)
        assertNull(state.requests[1].approval)
        assertEquals("$ 1,234.50", state.portfolio!!.total)
        assertEquals("accounts/glyph/ledger-account", state.portfolio!!.accounts[0].glyph)
        assertEquals("31566704", state.favorites!!.single().assetId)
    }

    @Test
    fun `ignores fields a newer phone adds and defaults the ones it drops`() {
        val state = WatchState.decode("""{"version":1,"later":{"a":1}}""")!!

        assertEquals(emptyList<WatchState.Request>(), state.requests)
        assertEquals("", state.text("approve"))
    }

    @Test
    fun `shows nothing for a cleared, broken or newer-version state`() {
        for (body in listOf("", "{", "[]", """{"version":2}""")) assertNull(body, WatchState.decode(body))
    }

    @Test
    fun `unpacks the QR modules row by row`() {
        val modules = WatchState.QrMatrix(3, "aa80").darkModules()

        assertArrayEquals(booleanArrayOf(true, false, true, false, true, false, true, false, true), modules)
    }

    @Test
    fun `refuses a QR that couldn't scan`() {
        for (qr in listOf(3 to "aa", 3 to "zz80", 0 to "", 178 to "aa", -1 to "aa")) {
            assertNull(WatchState.QrMatrix(qr.first, qr.second).darkModules())
        }
    }

    @Test
    fun `sends only the fields an action has`() {
        assertEquals("""{"type":"refresh"}""", WatchAction("refresh").encode())
        assertEquals(
            """{"type":"approve","requestId":"multisig:1","digest":"ab"}""",
            WatchAction("approve", requestId = "multisig:1", digest = "ab").encode(),
        )
        assertEquals(
            """{"type":"setPriceAlert","assetId":"1","isEnabled":false}""",
            WatchAction("setPriceAlert", assetId = "1", isEnabled = false).encode(),
        )
    }

    @Test
    fun `claims a result only for the matching answer`() {
        fun of(outcome: String, isApprove: Boolean) = OutcomeMessage.of("""{"outcome":"$outcome"}""", isApprove)

        assertEquals(OutcomeMessage.APPROVED, of("done", true))
        assertEquals(OutcomeMessage.OPEN_PHONE, of("done", false))
        assertEquals(OutcomeMessage.REJECTED, of("rejected", false))
        assertEquals(OutcomeMessage.OPEN_PHONE, of("rejected", true))
        assertEquals(OutcomeMessage.CHANGED, of("changed", true))
        assertEquals(OutcomeMessage.FAILED, of("failed", true))
        assertEquals(OutcomeMessage.OPEN_PHONE, of("later", true))
        assertEquals(OutcomeMessage.OPEN_PHONE, OutcomeMessage.of(null, true))
        assertEquals(OutcomeMessage.OPEN_PHONE, OutcomeMessage.of("nope", true))
    }
}
