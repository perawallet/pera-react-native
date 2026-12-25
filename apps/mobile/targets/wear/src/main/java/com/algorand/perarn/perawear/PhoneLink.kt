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

import android.content.Context
import android.net.Uri
import com.algorand.perarn.perawatch.WatchLink
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.wearable.CapabilityClient
import com.google.android.gms.wearable.DataClient
import com.google.android.gms.wearable.DataEvent
import com.google.android.gms.wearable.DataItem
import com.google.android.gms.wearable.DataMapItem
import com.google.android.gms.wearable.Wearable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withTimeoutOrNull

// Past the phone's own timeout, so its answer always lands first.
private const val SEND_TIMEOUT_MS = WatchLink.REPLY_TIMEOUT_MS + 5_000L

/** The phone's latest state, which Play services keeps across restarts, and the way to answer it. */
class PhoneLink(private val context: Context) {
    private val data = Wearable.getDataClient(context)
    private val current = MutableStateFlow<WatchState?>(null)
    val state: StateFlow<WatchState?> = current
    // A null state can also mean the phone cleared it. Only touched on the main thread.
    private var hasHeardFromPhone = false

    private val listener = DataClient.OnDataChangedListener { events ->
        events.filter { it.dataItem.uri.path == WatchLink.STATE_PATH }.forEach { event ->
            hasHeardFromPhone = true
            if (event.type == DataEvent.TYPE_DELETED) current.value = null else apply(event.dataItem)
        }
    }

    suspend fun start() {
        // Listening first: a state that lands while the stored one is read isn't missed.
        data.addListener(listener)
        try {
            val stored = data.getDataItems(Uri.Builder().scheme("wear").path(WatchLink.STATE_PATH).build()).await()
            try {
                if (!hasHeardFromPhone) stored.firstOrNull()?.let(::apply)
            } finally {
                stored.release()
            }
        } catch (_: ApiException) {
            // No stored state to show yet; the listener delivers the next one.
        }
    }

    fun stop() {
        data.removeListener(listener)
    }

    /** The phone's reply, or null when it wasn't reached. */
    suspend fun send(action: WatchAction): String? = withTimeoutOrNull(SEND_TIMEOUT_MS) {
        try {
            val phones = Wearable.getCapabilityClient(context)
                .getCapability(WatchLink.PHONE_CAPABILITY, CapabilityClient.FILTER_REACHABLE).await().nodes
            val phone = phones.firstOrNull { it.isNearby } ?: phones.firstOrNull() ?: return@withTimeoutOrNull null
            val body = action.encode().toByteArray()
            String(Wearable.getMessageClient(context).sendRequest(phone.id, WatchLink.ACTION_PATH, body).await())
        } catch (_: ApiException) {
            null
        }
    }

    // An unreadable state replaces the shown one too: it may be the phone turning privacy mode on.
    private fun apply(item: DataItem) {
        val body = DataMapItem.fromDataItem(item).dataMap.getString(WatchLink.STATE_KEY)
        current.value = body?.let(WatchState::decode)
    }
}
