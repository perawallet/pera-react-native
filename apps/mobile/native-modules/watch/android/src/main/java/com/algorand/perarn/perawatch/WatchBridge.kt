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
import android.os.Handler
import android.os.Looper
import com.google.android.gms.tasks.Task
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.CapabilityClient
import com.google.android.gms.wearable.PutDataMapRequest
import com.google.android.gms.wearable.Wearable

/** Shared by the Expo module and the listener service, which Android creates separately. */
object WatchBridge {
    val actions = WatchActions { delayMs, work ->
        Handler(Looper.getMainLooper()).postDelayed(work, delayMs)
    }

    @Volatile
    private var latestState: String? = null

    /** [json] is a WatchState, or "" to clear the watch. */
    fun pushState(context: Context, json: String): Task<*> {
        latestState = json
        return sendState(context)
    }

    /** Sends the latest state again, for a watch app installed after it was pushed. */
    fun sendState(context: Context): Task<*> {
        val app = context.applicationContext
        return Wearable.getCapabilityClient(app)
            .getCapability(WatchLink.WATCH_CAPABILITY, CapabilityClient.FILTER_ALL)
            .continueWithTask { watches ->
                // Read here, not captured above: a clear must win over a push still looking up nodes.
                val json = latestState ?: return@continueWithTask Tasks.forResult(null)
                val hasWatch = watches.isSuccessful && watches.result.nodes.isNotEmpty()
                // Balances aren't handed to Play services without a watch app to show them. A clear goes
                // instead: an earlier state may still be stored, and be older than privacy mode.
                val request = PutDataMapRequest.create(WatchLink.STATE_PATH)
                request.dataMap.putString(WatchLink.STATE_KEY, if (hasWatch) json else "")
                Wearable.getDataClient(app).putDataItem(request.asPutDataRequest().setUrgent())
            }
    }
}
