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

import {
    type AnalyticsService,
    type CrashReportingService,
    type NotificationOpenListener,
    type PushNotificationInitResult,
    type PushNotificationService,
    type PushTokenRefreshListener,
    type RemoteConfigService,
    type RemoteConfigValue,
    remoteConfigDefaultsRegistry,
} from '@perawallet/wallet-extension-platform'
import { isDebug } from '@perawallet/wallet-core-config'
import { logger, type Optional } from '@perawallet/wallet-core-shared'

const noop = (): void => {}

// Metro swaps this in for extensions/platform-react-native/src/services/firebase.ts,
// so it keeps that file's export name. Logs go through info/debug, never
// error: the logger may forward errors to crash reporting, which is this class.
export class RNFirebaseService
    implements
        AnalyticsService,
        CrashReportingService,
        PushNotificationService,
        RemoteConfigService
{
    isSupported(): boolean {
        return true
    }

    async initializeRemoteConfig(): Promise<void> {}

    // Read per call, not snapshotted at init, so a default declared later is served.
    private defaultOf(key: string): Optional<RemoteConfigValue> {
        return remoteConfigDefaultsRegistry.all()[key]
    }

    getStringValue(key: string, fallback?: string): string {
        const value = this.defaultOf(key)
        return value === undefined ? (fallback ?? '') : String(value)
    }

    getBooleanValue(key: string, fallback?: boolean): boolean {
        const value = this.defaultOf(key)
        return typeof value === 'boolean' ? value : (fallback ?? false)
    }

    getNumberValue(key: string, fallback?: number): number {
        const value = this.defaultOf(key)
        return typeof value === 'number' ? value : (fallback ?? 0)
    }

    async initializeNotifications(): Promise<PushNotificationInitResult> {
        return { token: undefined, unsubscribe: noop }
    }

    async getPushToken(): Promise<Optional<string>> {
        return undefined
    }

    addTokenRefreshListener(_listener: PushTokenRefreshListener): () => void {
        return noop
    }

    addNotificationOpenListener(
        _listener: NotificationOpenListener,
    ): () => void {
        return noop
    }

    initializeCrashReporting(): void {}

    recordNonFatalError(error: unknown, groupingKey?: string): void {
        if (isDebug) {
            logger.info('[crash-reporting] non-fatal', { error, groupingKey })
        }
    }

    logBreadcrumb(message: string): void {
        if (isDebug) {
            logger.debug('[crash-reporting] breadcrumb', { message })
        }
    }

    initializeAnalytics(): void {}

    logEvent(key: string, payload?: unknown): void {
        if (isDebug) {
            logger.debug('[analytics] event', { key, payload })
        }
    }

    setCollectionEnabled(_isEnabled: boolean): void {}
}
