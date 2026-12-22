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

import type { ComponentType } from 'react'
import type { Optional } from '@perawallet/wallet-core-shared'
import { withAgeGate } from '@components/AgeGated'
import '@modules/discover/shell'

// Screens a launch does not show, evaluated when first opened. Pass them to
// `getComponent`. `require` because it is synchronous: the screen renders in the
// same pass, with no fallback. A module that registers a store when it loads must
// also load at startup, as `@modules/discover/shell` does.
/* eslint-disable @typescript-eslint/no-require-imports -- a static import would evaluate the feature at startup */
const discover = () =>
    require('@modules/discover/routes') as typeof import('@modules/discover/routes')
const rekey = () => require('@modules/rekey') as typeof import('@modules/rekey')
const settings = () =>
    require('@modules/settings/routes') as typeof import('@modules/settings/routes')
const messages = () =>
    require('@modules/messages/routes') as typeof import('@modules/messages/routes')
const multisig = () =>
    require('@modules/multisig/routes') as typeof import('@modules/multisig/routes')
const swap = () =>
    require('@modules/swap/routes') as typeof import('@modules/swap/routes')
const onramp = () =>
    require('@modules/onramp/routes') as typeof import('@modules/onramp/routes')
/* eslint-enable @typescript-eslint/no-require-imports */

// Wrapped once: a new component on each call would remount the screen.
const gatedOnce = (load: () => ComponentType): (() => ComponentType) => {
    let gated: Optional<ComponentType>
    return () => (gated ??= withAgeGate(load()))
}

export const lazyScreens = {
    Settings: () => settings().SettingsStackNavigator,
    Messages: () => messages().MessagesStackNavigator,
    Multisig: () => multisig().MultisigStackNavigator,
    RekeyToStandard: () => rekey().RekeyToStandardStackNavigator,
    RekeyToQuantum: () => rekey().RekeyToQuantumStackNavigator,
    RekeyToLedger: () => rekey().RekeyToLedgerStackNavigator,
    RekeyToShared: () => rekey().RekeyToSharedStackNavigator,
    UndoRekey: () => rekey().UndoRekeyStackNavigator,
    RescanRekeyed: () => rekey().RescanRekeyedStackNavigator,
    DiscoverDetail: () => discover().DiscoverDetailScreen,
    DiscoverSearch: () => discover().DiscoverSearchScreen,
    DiscoverDapps: () => discover().DiscoverDappsScreen,
    DiscoverAllFavorites: () => discover().DiscoverAllFavoritesScreen,
    // Deeplinks reach these directly, past the age-gated Discover tab.
    DiscoverNews: gatedOnce(() => discover().DiscoverNewsScreen),
    DiscoverNewsDetail: gatedOnce(() => discover().DiscoverNewsDetailScreen),
    DiscoverTab: gatedOnce(() => discover().DiscoverTabScreen),
    SwapTab: gatedOnce(() => swap().SwapScreen),
    FundTab: gatedOnce(() => onramp().OnrampScreen),
}
