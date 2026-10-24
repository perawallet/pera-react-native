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

import { requireOptionalNativeModule } from 'expo'
import { logger } from '@perawallet/wallet-core-shared'
import type {
    WatchActionEvent,
    WatchQrRequest,
    WatchService,
    WidgetImageRequest,
} from '@perawallet/wallet-extension-platform'

const LOG_SOURCE = 'RNWatchService'

interface NativePeraWatch {
    pushState(json: string): Promise<void>
    clearState(): Promise<void>
    syncQrCodes(items: WatchQrRequest[]): Promise<void>
    syncImages(items: WidgetImageRequest[]): Promise<void>
    respond(actionId: string, body: string): Promise<void>
    addListener?(
        event: 'onWatchAction',
        listener: (event: WatchActionEvent) => void,
    ): { remove(): void }
}

const getNativeModule = (): NativePeraWatch | null =>
    requireOptionalNativeModule<NativePeraWatch>('PeraWatch')

// The watch is a best-effort mirror of app state: a failed push must never
// surface to the app, so every call degrades to a no-op.
export class RNWatchService implements WatchService {
    // Only the iOS build links the module.
    isSupported(): boolean {
        return getNativeModule() !== null
    }

    async pushState(json: string): Promise<void> {
        try {
            await getNativeModule()?.pushState(json)
        } catch (error) {
            logger.warn('pushState native call threw', {
                source: LOG_SOURCE,
                error,
            })
        }
    }

    async clearState(): Promise<void> {
        try {
            await getNativeModule()?.clearState()
        } catch (error) {
            logger.warn('clearState native call threw', {
                source: LOG_SOURCE,
                error,
            })
        }
    }

    async syncQrCodes(items: WatchQrRequest[]): Promise<void> {
        try {
            await getNativeModule()?.syncQrCodes(items)
        } catch (error) {
            logger.warn('syncQrCodes native call threw', {
                source: LOG_SOURCE,
                error,
            })
        }
    }

    async syncImages(items: WidgetImageRequest[]): Promise<void> {
        try {
            await getNativeModule()?.syncImages(items)
        } catch (error) {
            logger.warn('syncImages native call threw', {
                source: LOG_SOURCE,
                error,
            })
        }
    }

    onAction(listener: (event: WatchActionEvent) => void): () => void {
        const subscription = getNativeModule()?.addListener?.(
            'onWatchAction',
            listener,
        )
        return () => subscription?.remove()
    }

    async respond(actionId: string, body: string): Promise<void> {
        try {
            await getNativeModule()?.respond(actionId, body)
        } catch (error) {
            logger.warn('respond native call threw', {
                source: LOG_SOURCE,
                error,
            })
        }
    }
}
