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

import android.content.Context
import com.google.android.gms.tasks.Tasks
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.TimeUnit

private const val SEND_TIMEOUT_S = 10L

/** The Android half of the JS `PeraWatch` module; same API as PeraWatchModule.swift. */
class PeraWatchModule : Module() {
    private val context: Context
        get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

    override fun definition() = ModuleDefinition {
        Name("PeraWatch")

        Events("onWatchAction")

        OnStartObserving {
            WatchBridge.actions.attach(this@PeraWatchModule) { actionId, body, receivedAt ->
                sendEvent(
                    "onWatchAction",
                    mapOf("actionId" to actionId, "body" to body, "receivedAt" to receivedAt.toDouble()),
                )
            }
        }

        OnStopObserving {
            WatchBridge.actions.detach(this@PeraWatchModule)
        }

        // Not awaited: a phone without Play services or a Wear OS pairing fails every push, and the
        // next push, or the watch opening, sends the latest state anyway.
        AsyncFunction("pushState") { json: String ->
            WatchBridge.pushState(context, json)
            Unit
        }

        // Awaited: delete-all-data restarts the app after this, which must not drop the clear.
        AsyncFunction("clearState") {
            Tasks.await(WatchBridge.pushState(context, ""), SEND_TIMEOUT_S, TimeUnit.SECONDS)
            Unit
        }

        // Only the Apple Watch app reads QR images; this one draws the matrix in the state.
        AsyncFunction("syncQrCodes") { _: List<Map<String, String>> -> }

        AsyncFunction("respond") { actionId: String, body: String ->
            WatchBridge.actions.respond(actionId, body)
        }
    }
}
