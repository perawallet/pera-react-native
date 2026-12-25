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

export { ChromeAppLifecycleService } from './app-lifecycle'
export { ChromeKeyValueStorageService } from './key-value-storage'
export { AuthenticatedKeyValueStorage } from './authenticated-key-value-storage'
export { ChromeDeviceInfoService } from './device'
export { ChromeDatabaseService } from './database'
export { ChromeMonotonicClockService } from './monotonic-clock'
export {
    ChromeAgeGateService,
    ChromeAppIntegrityService,
    ChromeBiometricsService,
    ChromeCloudFileStorageService,
    ChromeMigrationService,
    ChromeSecureItemService,
    ChromeWalletProvisioningService,
    ChromeWatchService,
    ChromeWidgetsService,
} from './stubs'
export { ChromePushNotificationService } from './push-notifications'
export { ChromeRemoteConfigService } from './remote-config'
export { ChromeAnalyticsService } from './analytics'
export { ChromeCrashReportingService } from './crash-reporting'
