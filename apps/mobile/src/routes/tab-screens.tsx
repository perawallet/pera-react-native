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

import type React from 'react'
import { MenuScreen } from '@modules/menu/routes'
import { AccountStackNavigator } from '@modules/accounts/routes'
import { headeredLayout, safeAreaLayout } from '@layouts/index'
import type { CapabilityRequirement } from '@hooks/useCapability'
import { lazyScreens } from './lazy-screens'
import type { TabBarStackParamList } from './tab-types'

/** Shared shape of `@layouts/index`'s layout wrappers (`headeredLayout`, `safeAreaLayout`, …). */
export type TabScreenLayout = (props: {
    children: React.ReactNode
}) => React.ReactElement

export type TabScreenOptions = {
    tabBarButtonTestID?: string
}

type TabScreenComponent =
    | { component: React.ComponentType; getComponent?: never }
    | { component?: never; getComponent: () => React.ComponentType }

export type TabScreenDescriptor = TabScreenComponent & {
    name: keyof TabBarStackParamList
    layout?: TabScreenLayout
    options?: TabScreenOptions
    /** The tab is left out of the bar while this does not hold. */
    requires?: CapabilityRequirement
}

export const tabScreens: TabScreenDescriptor[] = [
    {
        // No `initialParams`: the tab bar re-dispatches navigate(name, params)
        // on every press, and only params identity keeps that a no-op instead
        // of re-navigating the stack to its last nested target.
        name: 'Home',
        component: AccountStackNavigator as React.ComponentType,
    },
    {
        name: 'Discover',
        getComponent: lazyScreens.DiscoverTab,
        layout: headeredLayout,
        requires: { platform: 'discoverTab', anyChain: 'discover' },
    },
    {
        name: 'Swap',
        getComponent: lazyScreens.SwapTab,
        layout: safeAreaLayout,
        requires: { platform: 'swapTab', anyChain: 'swap' },
    },
    {
        name: 'Fund',
        getComponent: lazyScreens.FundTab,
        layout: headeredLayout,
        // Fund stays visible when `onramp` is off: its screen shows the
        // informational placeholder instead of the purchase flow.
        requires: { platform: 'fundTab' },
    },
    {
        name: 'Menu',
        component: MenuScreen as React.ComponentType,
        layout: safeAreaLayout,
        options: { tabBarButtonTestID: 'tab_menu_button' },
    },
]
