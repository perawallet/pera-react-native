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

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.material3.AlertDialog
import androidx.wear.compose.material3.AlertDialogDefaults
import androidx.wear.compose.material3.CircularProgressIndicator
import androidx.wear.compose.material3.MaterialTheme
import androidx.wear.compose.material3.ProgressIndicatorDefaults
import androidx.wear.compose.material3.ScreenScaffold
import androidx.wear.compose.material3.Text
import androidx.wear.compose.material3.TextButton
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private const val HOLD_MS = 1_500
private const val SETTLED_SHOWN_MS = 2_000L

/**
 * One request: the amount, recipient and fee, then Approve (held) and Reject, or why the watch can't
 * answer it. Follows the phone's latest copy; one settled elsewhere closes it.
 */
@Composable
fun RequestScreen(
    requestId: String,
    state: WatchState,
    sender: RequestSender,
    canAnswer: Boolean,
    /** Read again as an answer is sent, not only when the app last resumed. */
    canAnswerNow: () -> Boolean,
    onClose: () -> Unit,
) {
    val phases by sender.phases.collectAsState()
    val phase = phases[requestId]
    val request = state.requests.firstOrNull { it.id == requestId }
    val digest = request?.approval?.digest
    val haptics = LocalHapticFeedback.current

    // An answer to the old contents says nothing about the new ones.
    var answeredDigest by remember { mutableStateOf(digest) }
    LaunchedEffect(digest) {
        if (digest != null && digest != answeredDigest) {
            answeredDigest = digest
            sender.dismissFailure(requestId)
        }
    }
    LaunchedEffect(phase, request == null) {
        val message = (phase as? RequestPhase.Finished)?.message
        if (message != null) {
            haptics.performHapticFeedback(
                if (message.isSettled) HapticFeedbackType.Confirm else HapticFeedbackType.Reject,
            )
        }
        if (phase != RequestPhase.Sending && (request == null || message?.isSettled == true)) {
            if (message != null) delay(SETTLED_SHOWN_MS)
            sender.dismissFailure(requestId)
            onClose()
        }
    }

    val listState = rememberScalingLazyListState(initialCenterItemIndex = 0)
    ScreenScaffold(scrollState = listState) { padding ->
        ScalingLazyColumn(state = listState, contentPadding = padding, modifier = Modifier.fillMaxSize()) {
            if (request != null) item { Summary(request, state) }
            when (phase) {
                RequestPhase.Sending -> item { CircularProgressIndicator() }
                is RequestPhase.Finished -> item {
                    Text(
                        state.text(phase.message.key),
                        textAlign = TextAlign.Center,
                        color = if (phase.message.isSettled) PeraColor.positive else PeraColor.negative,
                        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Assertive },
                    )
                }
                null -> Unit
            }
            val isOpen = phase == null || (phase is RequestPhase.Finished && !phase.message.isSettled)
            if (request == null || !isOpen) return@ScalingLazyColumn
            if (request.approval == null) {
                item { Caption(state.text("reviewOnPhone")) }
                return@ScalingLazyColumn
            }
            if (!canAnswer) {
                item { Caption(state.text("readOnly")) }
                return@ScalingLazyColumn
            }
            // The digest the phone just called changed can't succeed until a new state replaces it.
            if (phase != RequestPhase.Finished(OutcomeMessage.CHANGED)) {
                item {
                    // Keyed, so a hold under way restarts when the contents change: what is
                    // approved was on screen for the whole hold.
                    key(request.approval.digest) {
                        HoldToApprove(title = state.text("holdToApprove"), approveTitle = state.text("approve")) {
                            if (canAnswerNow()) sender.approve(requestId, request.approval.digest)
                        }
                    }
                }
            }
            item {
                Confirmed(title = state.text("reject"), onConfirm = {
                    if (canAnswerNow()) sender.reject(requestId)
                }) { ask ->
                    TextButton(onClick = ask, modifier = Modifier.fillMaxWidth()) {
                        Text(state.text("reject"), color = PeraColor.negative)
                    }
                }
            }
        }
    }
}

@Composable
private fun Summary(request: WatchState.Request, state: WatchState) {
    val approval = request.approval
    Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
        NetworkBadge(state.network)
        // One line: a dApp picks its name, and could otherwise write a fake amount above the real one.
        Caption(request.dappName ?: request.accountName ?: request.title, maxLines = 1)
        if (request.amount != null) {
            Text(request.amount, style = MaterialTheme.typography.titleLarge, textAlign = TextAlign.Center)
        }
        if (approval != null) {
            Caption("${state.text("from")} ${approval.fromName}")
            Caption("${state.text("to")} ${approval.toName ?: approval.toAddress}")
            // Under a known name too: the address is what is being signed for.
            if (approval.toName != null) Caption(approval.toAddress)
            Caption("${state.text("fee")} ${approval.fee}")
        }
    }
}

/** Approve as a press and hold, so a brushed wrist or a stray tap can't sign. */
@Composable
private fun HoldToApprove(title: String, approveTitle: String, onApprove: () -> Unit) {
    val scope = rememberCoroutineScope()
    val haptics = LocalHapticFeedback.current
    val progress = remember { Animatable(0f) }
    val approve by rememberUpdatedState(onApprove)

    Confirmed(title = approveTitle, onConfirm = onApprove) { ask ->
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            modifier = Modifier
                .fillMaxWidth()
                .pointerInput(Unit) {
                    detectTapGestures(onPress = {
                        val ring = scope.launch { progress.animateTo(1f, tween(HOLD_MS, easing = LinearEasing)) }
                        // Timed apart from the ring, which ends at once when animations are off.
                        val hold = scope.launch {
                            delay(HOLD_MS.toLong())
                            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                            approve()
                        }
                        tryAwaitRelease()
                        hold.cancel()
                        ring.cancel()
                        scope.launch { progress.animateTo(0f) }
                    })
                }
                // A screen reader can't time a hold, so its activation asks once more instead.
                .clearAndSetSemantics {
                    contentDescription = approveTitle
                    role = Role.Button
                    onClick { ask(); true }
                }
                .padding(vertical = 4.dp),
        ) {
            Box(contentAlignment = Alignment.Center) {
                CircularProgressIndicator(
                    progress = { progress.value },
                    modifier = Modifier.size(52.dp),
                    strokeWidth = 4.dp,
                    colors = ProgressIndicatorDefaults.colors(
                        indicatorColor = PeraColor.accent,
                        trackColor = PeraColor.holdTrack,
                    ),
                )
                Text("✓", color = PeraColor.accent, style = MaterialTheme.typography.titleLarge)
            }
            Text(title, color = PeraColor.accent, textAlign = TextAlign.Center, style = MaterialTheme.typography.labelMedium)
        }
    }
}

/** Puts a yes/no dialog in front of [onConfirm]; [content] gets the call that opens it. */
@Composable
private fun Confirmed(title: String, onConfirm: () -> Unit, content: @Composable (ask: () -> Unit) -> Unit) {
    var isAsking by remember { mutableStateOf(false) }
    content { isAsking = true }
    AlertDialog(
        visible = isAsking,
        onDismissRequest = { isAsking = false },
        title = { Text(title, textAlign = TextAlign.Center) },
        confirmButton = {
            AlertDialogDefaults.ConfirmButton(onClick = {
                isAsking = false
                onConfirm()
            })
        },
        dismissButton = { AlertDialogDefaults.DismissButton(onClick = { isAsking = false }) },
    )
}
