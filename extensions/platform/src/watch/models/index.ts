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

import type { WidgetImageRequest } from '../../widgets'

export type WatchQrRequest = {
    /** Stable key the watch looks the QR up by. */
    key: string
    /** Text encoded into the QR code. */
    payload: string
}

export type WatchActionEvent = {
    /** Correlates the action with the `respond` that answers it. */
    actionId: string
    /** JSON the watch sent. */
    body: string
    /** Unix ms when the phone's native side received it; it may wait there until JS subscribes. */
    receivedAt: number
}

export interface WatchService {
    /** False without the native watch module (Android, web), so the app can skip the watch work. */
    isSupported(): boolean
    /** JSON of a WatchState; the watch receives the latest one when it next runs. */
    pushState(json: string): Promise<void>
    clearState(): Promise<void>
    /** Renders each payload as a QR PNG on the phone and sends the ones the watch lacks. */
    syncQrCodes(items: WatchQrRequest[]): Promise<void>
    /** https images only; downsampled on the phone, sent by key. */
    syncImages(items: WidgetImageRequest[]): Promise<void>
    /** Calls `listener` for each action the watch sends. Returns an unsubscribe. */
    onAction(listener: (event: WatchActionEvent) => void): () => void
    respond(actionId: string, body: string): Promise<void>
}
