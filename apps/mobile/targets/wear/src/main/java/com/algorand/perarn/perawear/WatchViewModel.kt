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

import android.app.Application
import android.app.KeyguardManager
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

class WatchViewModel(application: Application) : AndroidViewModel(application) {
    private val link = PhoneLink(application)
    private val keyguard = application.getSystemService(KeyguardManager::class.java)
    private val alertsInFlight = MutableStateFlow<Set<String>>(emptySet())

    val state: StateFlow<WatchState?> = link.state
    val sender = RequestSender(viewModelScope, link::send)
    val sendingAlerts: StateFlow<Set<String>> = alertsInFlight

    init {
        viewModelScope.launch { link.start() }
    }

    /** A watch with no lock opens for anyone who picks it up, so it may show requests but not answer them. */
    fun canAnswer(): Boolean = keyguard.isDeviceSecure && !keyguard.isDeviceLocked

    /** Also makes the phone send its latest state again, which a newly installed watch app lacks. */
    fun refresh() {
        viewModelScope.launch { link.send(WatchAction("refresh")) }
    }

    fun setPriceAlert(assetId: String, isEnabled: Boolean, onFailure: () -> Unit) {
        if (assetId in alertsInFlight.value) return
        alertsInFlight.update { it + assetId }
        viewModelScope.launch {
            val reply = link.send(WatchAction("setPriceAlert", assetId = assetId, isEnabled = isEnabled))
            alertsInFlight.update { it - assetId }
            if (outcomeOf(reply) != "done") onFailure()
        }
    }

    override fun onCleared() = link.stop()
}
