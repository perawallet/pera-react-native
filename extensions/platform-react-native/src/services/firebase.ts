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
    type Crashlytics,
    getCrashlytics,
    log,
    recordError,
    setCrashlyticsCollectionEnabled,
} from '@react-native-firebase/crashlytics'
import {
    fetchAndActivate,
    getRemoteConfig,
    getValue,
    type RemoteConfig,
} from '@react-native-firebase/remote-config'
import {
    type Messaging,
    getInitialNotification,
    getMessaging,
    getToken,
    onMessage,
    onNotificationOpenedApp,
    onTokenRefresh,
} from '@react-native-firebase/messaging'
import {
    type Analytics,
    getAnalytics,
    logEvent as logEventGA,
    resetAnalyticsData,
    setAnalyticsCollectionEnabled,
    setConsent,
} from '@react-native-firebase/analytics'
import { Platform } from 'react-native'
import {
    AndroidImportance,
    addNotificationResponseReceivedListener,
    getPermissionsAsync,
    type NotificationRequest,
    requestPermissionsAsync,
    scheduleNotificationAsync,
    setNotificationChannelAsync,
    setNotificationHandler,
} from 'expo-notifications'
import {
    type CrashReportingService,
    type NotificationOpenListener,
    type NotificationOpenPayload,
    type PushNotificationInitResult,
    type PushNotificationService,
    type PushTokenRefreshListener,
    type RemoteConfigService,
    type AnalyticsService,
    remoteConfigDefaultsRegistry,
    type RemoteConfigDefaultsMap,
} from '@perawallet/wallet-extension-platform'
import { config, isDebug } from '@perawallet/wallet-core-config'
import {
    logger,
    withTimeout,
    toError,
    type Optional,
    type Nullable,
} from '@perawallet/wallet-core-shared'

const ANDROID_CHANNEL_ID = 'default'
const EVENT_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,39}$/

/**
 * `getRemoteConfig()` is typed as the Firebase-JS `RemoteConfig`, which exposes
 * `settings`/`defaultConfig` only as properties. The instance is really
 * `FirebaseConfigModule`, which also carries the awaitable equivalents — the
 * only way to know the native writes landed before fetching.
 */
type AwaitableRemoteConfig = RemoteConfig & {
    setConfigSettings(settings: {
        minimumFetchIntervalMillis: number
    }): Promise<void>
    setDefaults(defaults: RemoteConfigDefaultsMap): Promise<null>
}

// FCM/APNs registration is a known indefinite-hang surface offline. Bound the
// token fetch so cold-start degrades to a no-token result instead of stalling.
const FCM_TOKEN_FETCH_TIMEOUT_MS = 5000

// Startup waits this long for a fresh fetch once an earlier launch has
// activated values, instead of the full bound only a first launch needs. The
// fetch keeps running and activates when it lands.
const REMOTE_CONFIG_REFRESH_WAIT_MS = 1000

type RemoteConfigFetch = {
    fetched: Promise<void>
    hasEarlierFetch: boolean
}

// RNFB messaging owns remote pushes: it fires onMessage, onNotificationOpenedApp
// and getInitialNotification for them. expo-notifications also sees them on
// iOS, where it chains the notification-center delegate with RNFB, so it acts
// only on the local copy shown in the foreground or a remote push would be
// presented twice and routed twice.
const isRemotePush = ({ trigger }: NotificationRequest): boolean =>
    trigger !== null && 'type' in trigger && trigger.type === 'push'

const asNonEmptyString = (value: unknown): Optional<string> =>
    typeof value === 'string' && value.length > 0 ? value : undefined

/**
 * Pulls the actionable fields out of a push payload. Both expo-notifications
 * and FCM expose the dApp-supplied custom fields under `data`. `type`/`accountAddress`
 * are forwarded because some notifications (e.g. multisig sign requests) carry
 * no sign-request `url` and can only be routed by type.
 *
 * The push and the REST notifications API disagree on field names. FCM sends
 * `notification_type`, and names the shared account `multisig_account_address`
 * on a sign request while omitting it on an invitation; `/v1/notifications`
 * sends `type` and `account_address`. Reading only the REST spellings left
 * `type` undefined on every push, so multisig taps fell through to URL routing
 * and bounced to Home.
 *
 * Do NOT cover the invitation's missing address with the deeplink's `address`
 * param: its meaning varies by notification type — the shared account on a sign
 * request, the *invitee's* account on an invitation — so it yields a wrong
 * match rather than no match, which routing cannot detect.
 */
const extractNotificationPayload = (
    data: Optional<Record<string, unknown>>,
): NotificationOpenPayload => ({
    url: asNonEmptyString(data?.url),
    type:
        asNonEmptyString(data?.notification_type) ??
        asNonEmptyString(data?.type),
    accountAddress:
        asNonEmptyString(data?.account_address) ??
        asNonEmptyString(data?.multisig_account_address),
})

export class RNFirebaseService
    implements
        CrashReportingService,
        RemoteConfigService,
        AnalyticsService,
        PushNotificationService
{
    remoteConfig: Nullable<RemoteConfig> = null
    private remoteConfigInitInFlight: Nullable<Promise<RemoteConfigFetch>> =
        null
    private readonly activationListeners = new Set<() => void>()
    messaging: Nullable<Messaging> = null
    analytics: Nullable<Analytics> = null
    private isAnalyticsCollectionEnabled = false
    crashlytics: Nullable<Crashlytics> = null

    // Single listener (the app registers one at the root). A cold-start tap
    // resolves during init, before the app mounts its listener, so the payload
    // is buffered and replayed on the first registration.
    private notificationOpenListener: Nullable<NotificationOpenListener> = null
    private pendingNotificationPayload: Nullable<NotificationOpenPayload> = null
    // Same single-slot pattern, no replay: a foreground receive is only a
    // cache-freshness hint (see PushNotificationService).
    private notificationReceivedListener: Nullable<() => void> = null
    private unsubscribeNotifications: Nullable<() => void> = null

    isSupported(): boolean {
        return true
    }

    private emitNotificationOpen(
        data: Optional<Record<string, unknown>>,
    ): void {
        const payload = extractNotificationPayload(data)
        // Nothing actionable — neither a deeplink URL nor a type to route by.
        if (!payload.url && !payload.type) {
            return
        }
        if (this.notificationOpenListener) {
            this.notificationOpenListener(payload)
        } else {
            this.pendingNotificationPayload = payload
        }
    }

    addNotificationOpenListener(
        listener: NotificationOpenListener,
    ): () => void {
        this.notificationOpenListener = listener
        if (this.pendingNotificationPayload) {
            listener(this.pendingNotificationPayload)
            this.pendingNotificationPayload = null
        }
        return () => {
            if (this.notificationOpenListener === listener) {
                this.notificationOpenListener = null
            }
        }
    }

    addNotificationReceivedListener(listener: () => void): () => void {
        this.notificationReceivedListener = listener
        return () => {
            if (this.notificationReceivedListener === listener) {
                this.notificationReceivedListener = null
            }
        }
    }

    addActivationListener(listener: () => void): () => void {
        this.activationListeners.add(listener)
        return () => {
            this.activationListeners.delete(listener)
        }
    }

    private notifyActivationListeners(): void {
        for (const listener of [...this.activationListeners]) {
            try {
                listener()
            } catch (error) {
                logger.warn('Remote Config activation listener threw', {
                    source: 'FirebaseService.initializeRemoteConfig',
                    error,
                })
            }
        }
    }

    /**
     * Single-flight: a second concurrent fetch makes Firebase cancel the one
     * already in flight (the same NSURLErrorCancelled that broke this before),
     * so overlapping callers share one initialization. Cleared once the fetch
     * settles, so a later call still refetches.
     *
     * Once an earlier launch has activated values, resolves after at most
     * `REMOTE_CONFIG_REFRESH_WAIT_MS` even if the fetch has not landed: reads
     * then serve the previous launch's values, and the fetch activates late.
     */
    async initializeRemoteConfig(): Promise<void> {
        this.remoteConfigInitInFlight ??= this.startRemoteConfigFetch().catch(
            (error: unknown) => {
                this.remoteConfigInitInFlight = null
                throw error
            },
        )

        const { fetched, hasEarlierFetch } = await this.remoteConfigInitInFlight
        if (!hasEarlierFetch) {
            return fetched
        }
        await withTimeout(
            fetched,
            REMOTE_CONFIG_REFRESH_WAIT_MS,
            'remote config refresh',
        ).catch(() => {
            this.logEvent('remote_config_refresh_capped')
            logger.info(
                'Remote Config refresh still running; serving the previous launch values this session',
                { source: 'FirebaseService.initializeRemoteConfig' },
            )
        })
    }

    private async startRemoteConfigFetch(): Promise<RemoteConfigFetch> {
        const remoteConfig = getRemoteConfig() as AwaitableRemoteConfig
        this.remoteConfig = remoteConfig

        // Must be awaited, not assigned. The `settings`/`defaultConfig` setters
        // are fire-and-forget (`void this.setConfigSettings(...)`) and queue the
        // native call on a microtask, while `fetchAndActivate` reaches native
        // synchronously — so assigning then fetching dispatched the fetch FIRST,
        // and native `setDefaults` then reset the config database mid-flight and
        // cancelled it (NSURLErrorCancelled → RC error 8003) on every launch.
        // The fetch never once succeeded, so every key served its bundled
        // default — an empty `staking_projects_i18n` among them.
        await remoteConfig.setConfigSettings({
            // Firebase persists this interval across launches, so an hour in dev
            // means freshly published values are invisible for an hour.
            minimumFetchIntervalMillis: isDebug
                ? 0
                : config.remoteConfigRefreshTime,
        })
        await remoteConfig.setDefaults(remoteConfigDefaultsRegistry.all())

        // RNFB's fetchTimeMillis is a JS cache seeded at -1 and only refreshed by
        // the constants native returns, so read it after the awaited setters and
        // before the fetch updates it. Native reports -1 (Android) / 0 (iOS) when
        // nothing was fetched.
        const hasEarlierFetch = remoteConfig.fetchTimeMillis > 0

        const fetched = fetchAndActivate(remoteConfig)
            .then(
                () => this.notifyActivationListeners(),
                (error: unknown) => {
                    // Best-effort — cached/default values still serve. Logged
                    // because a silent catch here is what hid the failure
                    // above: every remote value quietly degraded to its default
                    // with no signal at all.
                    logger.warn(
                        'Remote Config fetch failed; serving cached or default values',
                        {
                            source: 'FirebaseService.initializeRemoteConfig',
                            error,
                        },
                    )
                },
            )
            .finally(() => {
                this.remoteConfigInitInFlight = null
            })

        return { fetched, hasEarlierFetch }
    }

    getStringValue(key: string, fallback?: string): string {
        try {
            if (!this.remoteConfig) {
                return fallback ?? ''
            }
            return getValue(this.remoteConfig, key).asString()
        } catch {
            return fallback ?? ''
        }
    }
    getBooleanValue(key: string, fallback?: boolean): boolean {
        try {
            if (!this.remoteConfig) {
                return fallback ?? false
            }
            const value = getValue(this.remoteConfig, key)
            // `initializeRemoteConfig` seeds every boolean flag via
            // `setDefaults`, so `getValue` resolves without throwing even when
            // nothing has been fetched — it just returns the baked-in default
            // (source 'default'), or 'static' when the key is unknown. Treating
            // that as a real value would silently override the caller's
            // fallback (e.g. hiding Pera Card in dev/staging, where the fallback
            // is meant to enable it). Only trust a genuinely fetched value;
            // otherwise honour the caller's fallback.
            if (value.getSource() === 'remote') {
                return value.asBoolean()
            }
            return fallback ?? false
        } catch {
            return fallback ?? false
        }
    }
    getNumberValue(key: string, fallback?: number): number {
        try {
            if (!this.remoteConfig) {
                return fallback ?? 0
            }
            return getValue(this.remoteConfig, key).asNumber()
        } catch {
            return fallback ?? 0
        }
    }

    /**
     * FCM registration + token. Time-boxed because getMessaging/getToken can
     * hang indefinitely offline; failures degrade to `undefined` rather than
     * rejecting.
     */
    private async fetchToken(): Promise<Optional<string>> {
        try {
            return await withTimeout(
                (async () => {
                    this.messaging ??= await getMessaging()
                    return getToken(this.messaging)
                })(),
                FCM_TOKEN_FETCH_TIMEOUT_MS,
                'FCM token fetch',
            )
        } catch {
            // noop — degrade to no token (offline or timed-out registration)
            return undefined
        }
    }

    async getPushToken(): Promise<Optional<string>> {
        try {
            const { granted } = await getPermissionsAsync()
            if (!granted) {
                return undefined
            }
        } catch {
            return undefined
        }

        return this.fetchToken()
    }

    addTokenRefreshListener(listener: PushTokenRefreshListener): () => void {
        let detach: Optional<() => void>
        let cancelled = false

        // `getMessaging` is async and may not have run yet (a cold start that
        // timed out or was denied permission leaves `messaging` null), so
        // attach lazily instead of silently dropping the subscription.
        void (async () => {
            try {
                this.messaging ??= await getMessaging()
                if (cancelled) return
                detach = onTokenRefresh(this.messaging, listener)
            } catch {
                // No messaging instance — rotation events are unavailable. The
                // resume-time `getPushToken` re-read still covers the gap.
            }
        })()

        return () => {
            cancelled = true
            detach?.()
        }
    }

    async initializeNotifications(): Promise<PushNotificationInitResult> {
        // Allow user to opt into notifications. A rejection here (native
        // permission surface failing offline) degrades to "not authorized"
        // rather than rejecting the whole cold-start bootstrap.
        let isGranted: boolean
        try {
            isGranted = (await requestPermissionsAsync()).granted
        } catch {
            isGranted = false
        }

        if (!isGranted) {
            return {
                token: undefined,
                unsubscribe: () => {},
            }
        }

        if (Platform.OS === 'android') {
            await setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
                name: 'Default',
                importance: AndroidImportance.DEFAULT,
                enableVibrate: true,
            })
        }

        // Without a handler expo-notifications presents nothing in the
        // foreground. On Android, `shouldPlaySound: false` also suppresses the
        // alert itself.
        setNotificationHandler({
            handleNotification: async notification => {
                const isShown = !isRemotePush(notification.request)
                return {
                    shouldShowBanner: isShown,
                    shouldShowList: isShown,
                    shouldPlaySound: isShown,
                    shouldSetBadge: false,
                }
            },
        })

        const token = await this.fetchToken()

        // This service outlives the UI, so a recreated Android activity or a
        // bootstrap retry runs this again. No await between here and storing the
        // new unsubscribe, or overlapping runs would both stay registered.
        this.unsubscribeNotifications?.()

        // Foreground message handler (show a local notification)
        const unsubscribeOnMessage = this.messaging
            ? onMessage(this.messaging, async remoteMessage => {
                  const title =
                      remoteMessage.notification?.title ?? 'Notification'
                  const body = remoteMessage.notification?.body ?? undefined

                  // Any push implies server-side unread state changed — let
                  // the app refresh its badge/inbox without waiting out the
                  // poll interval.
                  this.notificationReceivedListener?.()

                  await scheduleNotificationAsync({
                      content: { title, body, data: remoteMessage.data },
                      trigger:
                          Platform.OS === 'android'
                              ? { channelId: ANDROID_CHANNEL_ID }
                              : null,
                  })
              })
            : () => {}

        // A tap on the local copy shown in the foreground.
        const responseSubscription = addNotificationResponseReceivedListener(
            ({ notification }) => {
                if (isRemotePush(notification.request)) return
                this.emitNotificationOpen(notification.request.content.data)
            },
        )

        // Tap that resumed the app from the background (FCM notification
        // message handled natively while backgrounded).
        const unsubscribeOnOpened = this.messaging
            ? onNotificationOpenedApp(this.messaging, remoteMessage => {
                  this.emitNotificationOpen(remoteMessage?.data)
              })
            : () => {}

        // Tap that cold-started the app. Buffered until the app registers its
        // listener (see addNotificationOpenListener).
        if (this.messaging) {
            void getInitialNotification(this.messaging).then(remoteMessage => {
                if (remoteMessage) {
                    this.emitNotificationOpen(remoteMessage.data)
                }
            })
        }

        const unsubscribe = () => {
            unsubscribeOnMessage?.()
            responseSubscription.remove()
            unsubscribeOnOpened()
        }
        this.unsubscribeNotifications = unsubscribe

        return { token, unsubscribe }
    }

    initializeCrashReporting(): void {
        this.crashlytics = getCrashlytics()
        // Collect only from signed releases (staging QA + store prod). Debug
        // builds — local Metro/Expo bundles of either variant — otherwise
        // report local-only failures (unresolved dev modules, hot-reload
        // errors) into the SAME Firebase app as their variant's signed
        // release, drowning real crashes in noise. `isDebug` is the
        // debug-vs-release axis; the app variant is the wrong signal here.
        // Fire-and-forget: the setting is best-effort and a failure must not
        // block crash reporting from initializing.
        void setCrashlyticsCollectionEnabled(this.crashlytics, !isDebug)
    }

    /**
     * `groupingKey` maps onto RN Firebase's `jsErrorName`, which prepends a
     * synthetic top stack frame carrying that string. Crashlytics fingerprints
     * non-fatals on the exception class plus the top frames, and every JS
     * non-fatal arrives as the same class — so that injected frame is the only
     * lever that separates two distinct error sites into distinct issues. It
     * also titles the issue, which is why the key should read as a description.
     *
     * Omit it and the error's real stack does the grouping, which is preferable
     * when there is one.
     */
    recordNonFatalError(error: unknown, groupingKey?: string): void {
        if (!this.crashlytics) {
            return
        }

        const reportable = toError(error)
        recordError(this.crashlytics, reportable, groupingKey)
    }

    logBreadcrumb(message: string): void {
        if (!this.crashlytics) {
            return
        }
        log(this.crashlytics, message)
    }

    initializeAnalytics(): void {
        this.analytics = getAnalytics()
        this.applyAnalyticsConsent(this.analytics)
    }

    logEvent(key: string, payload?: Record<string, unknown>): void {
        if (!this.analytics || !this.isAnalyticsCollectionEnabled) return
        if (!EVENT_NAME_PATTERN.test(key)) {
            logger.warn('[analytics] Invalid Firebase event name')
            return
        }

        const reportFailure = (error: unknown) => {
            logger.warn('[analytics] Firebase event delivery failed', { error })
        }
        try {
            // The SDK types this as void, but its native call can return a promise.
            void Promise.resolve(
                logEventGA<string>(this.analytics, key, payload),
            ).catch(reportFailure)
        } catch (error) {
            reportFailure(error)
        }
    }

    setCollectionEnabled(isEnabled: boolean): void {
        this.isAnalyticsCollectionEnabled = isEnabled
        if (this.analytics) this.applyAnalyticsConsent(this.analytics)
    }

    // firebase.json keeps collection off and every consent type denied at
    // launch; this is the only place either is switched on. The ad types stay
    // denied regardless, since the app serves no ads.
    private applyAnalyticsConsent(analytics: Analytics): void {
        const isEnabled = this.isAnalyticsCollectionEnabled
        const consent = {
            analytics_storage: isEnabled,
            ad_storage: false,
            ad_user_data: false,
            ad_personalization: false,
        }
        const steps = isEnabled
            ? [
                  setConsent(analytics, consent),
                  setAnalyticsCollectionEnabled(analytics, true),
              ]
            : [
                  // Collection first: denying storage while it is still on
                  // lets the SDK send a ping without an id.
                  setAnalyticsCollectionEnabled(analytics, false),
                  setConsent(analytics, consent),
                  // On every start without consent, not only on withdrawal: a
                  // reset cut short would link the next wallet to this one.
                  resetAnalyticsData(analytics),
              ]
        Promise.all(steps).catch((error: unknown) =>
            logger.warn('[analytics] Failed to apply consent', { error }),
        )
    }
}
