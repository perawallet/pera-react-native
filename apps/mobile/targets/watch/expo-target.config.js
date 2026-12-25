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

/* eslint-disable @typescript-eslint/no-require-imports */
const path = require('path')

/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = config => ({
  type: 'watch',
  // Must differ from the PeraWatch native-module pod: both emit a Swift module named
  // after themselves, and the app could import the watch's instead of the pod.
  name: 'PeraWatchApp',
  displayName: 'Pera',
  bundleIdentifier: '.watchkitapp',
  deploymentTarget: '11.0',
  // The app's per-variant icon, whose path is relative to apps/mobile. apple-targets
  // joins this value onto the target folder, so it must be relative to this folder:
  // an absolute path would be appended to it and no icon would be generated.
  icon: path.relative(
    __dirname,
    path.resolve(__dirname, '../..', config.ios?.icon ?? config.icon),
  ),
  frameworks: [
    'SwiftUI',
    'WatchConnectivity',
    'UserNotifications',
    'LocalAuthentication',
  ],
  // The watch is always dark, so only the dark values of src/theme/tokens/dark.ts,
  // under the widget's token names.
  colors: {
    background: '#18181B',
    layerGrayLighter: '#27272A',
    textMain: '#F1F1F2',
    textGray: '#A1A1AA',
    positive: '#2CB7BC',
    negative: '#FF6D5F',
    testnetBg: '#EDB21C',
    testnetText: '#18181B',
    // Brand accents for the watch's own design; the app's tokens have no dark-only
    // equivalents for these.
    accent: '#FFEE55',
    onAccent: '#18181B',
    secondary: '#AC8EFF',
    secondaryBg: '#3B2F66',
    dapp: '#6BE9D6',
    dappBg: '#13424A',
    pink: '#ED93B1',
    pinkBg: '#4A2440',
    holdTrack: '#3A3A3E',
    // The app's account icon backgrounds (accountIcon*Bg), the same in both themes.
    accountTurquoiseBg: '#8BF4DB',
    accountPurpleBg: '#8755D5',
    accountMagentaBg: '#9B1F69',
    accountPinkBg: '#F5B2C6',
    accountNeutralBg: '#F1F1F2',
  },
  images: {
    peraLogo: '../../assets/images/widget-logo.png',
    // The app's account glyphs (assets/icons/accounts/glyph), rasterized at 72 px:
    // apple-targets only resizes images, and can't draw a non-symbol SVG.
    accountAlgo25: '../../assets/images/watch/account-algo25.png',
    accountHdwallet: '../../assets/images/watch/account-hdwallet.png',
    accountLedger: '../../assets/images/watch/account-ledger.png',
    accountMultisig: '../../assets/images/watch/account-multisig.png',
    accountQuantum: '../../assets/images/watch/account-quantum.png',
    accountWatch: '../../assets/images/watch/account-watch.png',
    accountUnknown: '../../assets/images/watch/account-unknown.png',
  },
})
