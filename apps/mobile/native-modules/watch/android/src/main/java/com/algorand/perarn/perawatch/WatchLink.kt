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

/**
 * The Data Layer names both ends use. The Wear OS app compiles this same file through a symlink.
 *
 * phone -> watch  data item at [STATE_PATH], [STATE_KEY] = WatchState JSON, or "" once cleared
 * watch -> phone  request at [ACTION_PATH], a WatchAction JSON answered with a reply JSON
 */
object WatchLink {
    const val STATE_PATH = "/pera/watch/state"
    const val STATE_KEY = "state"
    const val ACTION_PATH = "/pera/watch/action"

    // Declared in each app's res/values/wear.xml.
    const val PHONE_CAPABILITY = "pera_phone"
    const val WATCH_CAPABILITY = "pera_watch"

    /** When the phone answers for a JS that didn't; the watch waits longer than this. */
    const val REPLY_TIMEOUT_MS = 20_000L
}
