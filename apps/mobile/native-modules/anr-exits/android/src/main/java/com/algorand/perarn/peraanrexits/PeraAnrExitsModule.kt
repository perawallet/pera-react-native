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

package com.algorand.perarn.peraanrexits

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class PeraAnrExitsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("PeraAnrExits")

    AsyncFunction("anrExitsSinceUpdate") {
      anrExitsSinceUpdate(appContext.reactContext ?: throw Exceptions.ReactContextLost())
    }
  }

  private fun anrExitsSinceUpdate(context: Context): List<Map<String, Any?>> {
    // Android 11 and 12 list the exit but not what caused the ANR.
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return emptyList()
    val updatedAt = context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime
    val activityManager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
    return activityManager.getHistoricalProcessExitReasons(null, 0, 0)
      .filter { it.reason == ApplicationExitInfo.REASON_ANR && it.timestamp > updatedAt }
      .map { mapOf("timestamp" to it.timestamp.toDouble(), "description" to it.description) }
  }
}
