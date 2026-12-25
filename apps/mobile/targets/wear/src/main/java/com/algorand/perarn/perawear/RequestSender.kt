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

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** How long a settled answer hides the buttons if the phone's state never drops the request. */
private const val SETTLED_LIFETIME_MS = 60_000L

sealed interface RequestPhase {
    data object Sending : RequestPhase
    data class Finished(val message: OutcomeMessage) : RequestPhase
}

/**
 * Approves and rejects, by request id. It outlives the detail screen, so leaving and reopening that
 * screen mid-send neither sends twice nor loses the answer. Main thread only.
 */
class RequestSender(
    private val scope: CoroutineScope,
    private val send: suspend (WatchAction) -> String?,
) {
    private val current = MutableStateFlow<Map<String, RequestPhase>>(emptyMap())
    val phases: StateFlow<Map<String, RequestPhase>> = current

    fun approve(requestId: String, digest: String) =
        start(WatchAction("approve", requestId = requestId, digest = digest), requestId, isApprove = true)

    fun reject(requestId: String) =
        start(WatchAction("reject", requestId = requestId), requestId, isApprove = false)

    /** Drops an unsettled answer, on leaving the request or when its contents changed. */
    fun dismissFailure(requestId: String) {
        val phase = current.value[requestId]
        if (phase is RequestPhase.Finished && !phase.message.isSettled) current.update { it - requestId }
    }

    private fun start(action: WatchAction, requestId: String, isApprove: Boolean) {
        val phase = current.value[requestId]
        if (phase == RequestPhase.Sending) return
        if (phase is RequestPhase.Finished && phase.message.isSettled) return
        current.update { it + (requestId to RequestPhase.Sending) }
        scope.launch {
            val answer = RequestPhase.Finished(OutcomeMessage.of(send(action), isApprove))
            current.update { it + (requestId to answer) }
            if (answer.message.isSettled) {
                delay(SETTLED_LIFETIME_MS)
                current.update { it - requestId }
            }
        }
    }
}
