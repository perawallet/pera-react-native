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

import { isAndroid } from '@utils/platform'
import type {
    RouteCapabilities,
    RouteCapabilityRestrictions,
} from './capabilities-types'
import { isDeveloperGalleryIncluded } from './developer-gallery'
import { isMigrationDevToolsIncluded } from './migration-dev-tools'

export type {
    RouteCapabilities,
    RouteCapability,
    RouteCapabilityRestrictions,
} from './capabilities-types'

export const routeCapabilities: RouteCapabilities = {
    discoverTab: true,
    swapTab: true,
    fundTab: true,
    staking: true,
    peraCard: true,
    giftCards: true,
    inAppWebView: true,
    qrScanner: true,
    ledgerUsb: isAndroid(),
    // Native keeps the camera; paste has no reason to exist there.
    deepLinkPaste: false,
    pushNotificationSettings: true,
    walletConnectSettings: true,
    passkeysAutofillSettings: true,
    accountDrawer: true,
    storeRating: true,
    deleteAllDataSuccessSheet: true,
    confirmationModeSetting: true,
    analyticsConsent: true,
    hapticFeedback: true,
    developerSettings: true,
    developerGallery: isDeveloperGalleryIncluded,
    migrationDevTools: isMigrationDevToolsIncluded,
    vaultSecuritySettings: false,
    pin: true,
    quantum: true,
    rekeyFlows: true,
    sharedAccounts: true,
    // Native lists WalletConnect sessions under its own menu entry instead.
    connectionsSettings: false,
    // Platform gate only: native can host the password manager. The surface
    // itself stays dark behind useIsPasswordManagerEnabled, which needs the
    // enable_password_manager remote flag and never opens in production, the
    // variant whose native credential provider is compiled out.
    passwordManager: true,
}

export const routeCapabilityRestrictions: RouteCapabilityRestrictions = {}
