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

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.wear.compose.foundation.AmbientMode
import androidx.wear.compose.foundation.rememberAmbientModeManager

class MainActivity : ComponentActivity() {
    private val model: WatchViewModel by viewModels()
    // Read on every resume: a lock is only added or removed in Settings, outside the app.
    private var canAnswer by mutableStateOf(false)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            PeraTheme {
                val ambient = rememberAmbientModeManager()
                Box(Modifier.fillMaxSize()) {
                    WatchApp(model, canAnswer)
                    // Wear OS keeps the app on the dimmed screen, where anyone near the wrist could read it.
                    if (ambient.currentAmbientMode is AmbientMode.Ambient) DimmedCover()
                }
            }
        }
        // Another app drawing over this one must not be able to steer a tap onto Approve.
        window.decorView.filterTouchesWhenObscured = true
    }

    override fun onResume() {
        super.onResume()
        canAnswer = model.canAnswer()
        model.refresh()
    }
}
