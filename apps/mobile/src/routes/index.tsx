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

import { NavigationContainer } from '@react-navigation/native'
import {
    useFoundAccounts,
    useHasAccounts,
} from '@perawallet/wallet-core-accounts'
import { useNeedsMigration } from '@perawallet/wallet-core-migrate'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { BottomSheetManager } from '@modules/bottom-sheet'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import { StakingScreen } from '@modules/staking'
import { useIsNativeDiscover } from '@hooks/useIsNativeDiscover'
import { withAgeGate } from '@components/AgeGated'
import { BannersCarouselModalScreen } from '@modules/banners/routes'
import { SCREEN_ANIMATION_CONFIG } from '@constants/ui'
import {
    OnboardingStackNavigator,
    AddAccountStackNavigator,
} from '@modules/onboarding/routes'
import { screenListeners } from './listeners'
import { TabBarStackNavigator } from './tabbar'
import { ContactsStackNavigator } from '@modules/contacts/routes'
import { useShowOnboarding } from '@hooks/useShowOnboarding'
import { useIsPeraCardEnabled } from '@hooks/useIsPeraCardEnabled'
import { useCapabilityCheck } from '@hooks/useCapability'
import {
    MESSAGES_REQUIREMENTS,
    rekeyRequirementFor,
} from '@hooks/capabilityRequirements'
import { getNavigationTheme } from '@theme/theme'
import { useIsDarkMode } from '@hooks/useIsDarkMode'
import { TransactionDetailsScreen } from '@modules/signing/routes'
import { GroupTransactionListScreen } from '@modules/algorand/routes'
import { useIsOnboarding } from '@modules/onboarding'
import { MigrationSplashScreen } from '@modules/migration'
import { FoundWalletsScreen } from '@modules/account-recovery/routes'

import type { RootStackParamList } from './types'
import { fullScreenLayout, safeAreaLayout } from '@layouts/index'
import { headeredScreen } from './screen-options'
import { PeraCardStackNavigator, peraCardFlowScreens } from '@modules/card'
import { BackupStackNavigator } from '@modules/backup'
import { SearchStackNavigator } from '@modules/search'
import { lazyScreens } from './lazy-screens'
import { navigationRef } from './navigationRef'

const RootStack = createNativeStackNavigator<RootStackParamList>()

// Age-gated at the navigator so the screen (and its data fetching) only mounts
// for users who pass the gate; blocked users see the restricted view instead.
const GatedStakingScreen = withAgeGate(StakingScreen)

export const MainRoutes = () => {
    const showOnboarding = useShowOnboarding()
    const isDarkMode = useIsDarkMode()
    const navTheme = getNavigationTheme(isDarkMode ? 'dark' : 'light')
    const hasAccounts = useHasAccounts()
    const { isOnboarding } = useIsOnboarding()
    const { needsMigration } = useNeedsMigration()
    const { isOffered: isFoundWalletsOffered } = useFoundAccounts()
    const isPeraCardEnabled = useIsPeraCardEnabled()
    const isAllowed = useCapabilityCheck()
    // A multichain build shows the native Discover, which owns the search
    // route; an Algorand-only one keeps the web app and its detail route.
    const isNativeDiscover = useIsNativeDiscover()
    const rekeyRequirement = rekeyRequirementFor(ALGORAND_CHAIN_ID)

    return (
        <NavigationContainer
            ref={navigationRef}
            theme={navTheme}
        >
            <BottomSheetManager />
            <RootStack.Navigator
                screenOptions={{
                    headerShown: false,
                    statusBarStyle: isDarkMode ? 'light' : 'dark',
                    ...SCREEN_ANIMATION_CONFIG,
                }}
                screenListeners={screenListeners}
            >
                {needsMigration && (
                    <RootStack.Screen
                        name='MigrationSplash'
                        component={MigrationSplashScreen}
                        options={{ statusBarStyle: 'dark' }}
                    />
                )}
                {!needsMigration && isFoundWalletsOffered && (
                    <RootStack.Screen
                        name='FoundWallets'
                        component={FoundWalletsScreen}
                    />
                )}
                {!needsMigration && showOnboarding && (
                    <RootStack.Screen
                        name='Onboarding'
                        component={OnboardingStackNavigator}
                    />
                )}
                {!needsMigration && hasAccounts && !isOnboarding && (
                    <>
                        <RootStack.Screen
                            name='TabBar'
                            component={TabBarStackNavigator}
                        />
                        {MESSAGES_REQUIREMENTS.some(isAllowed) && (
                            <RootStack.Screen
                                name='Messages'
                                options={{
                                    headerShown: false,
                                }}
                                layout={fullScreenLayout}
                                getComponent={lazyScreens.Messages}
                            />
                        )}
                        <RootStack.Screen
                            name='Settings'
                            getComponent={lazyScreens.Settings}
                        />
                        <RootStack.Screen
                            name='Contacts'
                            component={ContactsStackNavigator}
                        />
                        {isAllowed({ anyChain: 'assetSearch' }) && (
                            <RootStack.Screen
                                name='Search'
                                component={SearchStackNavigator}
                            />
                        )}
                        <RootStack.Screen
                            name='AddAccount'
                            component={AddAccountStackNavigator}
                        />
                        {isAllowed({
                            platform: 'sharedAccounts',
                            anyChain: 'multisig',
                        }) && (
                            <RootStack.Screen
                                name='Multisig'
                                getComponent={lazyScreens.Multisig}
                            />
                        )}
                        {isPeraCardEnabled && (
                            <>
                                <RootStack.Screen
                                    name='PeraCard'
                                    component={PeraCardStackNavigator}
                                />
                                {peraCardFlowScreens.map(screen => (
                                    <RootStack.Screen
                                        key={screen.name}
                                        name={screen.name}
                                        options={screen.options}
                                        layout={fullScreenLayout}
                                        component={screen.component}
                                    />
                                ))}
                            </>
                        )}
                        {isAllowed({ anyChain: 'mnemonicBackup' }) && (
                            <RootStack.Screen
                                name='BackupWallet'
                                component={BackupStackNavigator}
                                options={{ headerShown: false }}
                            />
                        )}
                        {isAllowed(rekeyRequirement) && (
                            <RootStack.Screen
                                name='RekeyToStandard'
                                getComponent={lazyScreens.RekeyToStandard}
                            />
                        )}
                        {isAllowed({
                            ...rekeyRequirement,
                            anyChain: 'quantumAccounts',
                        }) && (
                            <RootStack.Screen
                                name='RekeyToQuantum'
                                getComponent={lazyScreens.RekeyToQuantum}
                            />
                        )}
                        {isAllowed(rekeyRequirement) && (
                            <RootStack.Screen
                                name='UndoRekey'
                                getComponent={lazyScreens.UndoRekey}
                            />
                        )}
                        {isAllowed({
                            ...rekeyRequirement,
                            anyChain: 'ledger',
                        }) && (
                            <RootStack.Screen
                                name='RekeyToLedger'
                                getComponent={lazyScreens.RekeyToLedger}
                            />
                        )}
                        {isAllowed({
                            ...rekeyRequirement,
                            anyChain: 'multisig',
                        }) && (
                            <RootStack.Screen
                                name='RekeyToShared'
                                getComponent={lazyScreens.RekeyToShared}
                            />
                        )}
                        {isAllowed(rekeyRequirement) && (
                            <RootStack.Screen
                                name='RescanRekeyed'
                                getComponent={lazyScreens.RescanRekeyed}
                            />
                        )}
                        {isAllowed({
                            platform: 'staking',
                            anyChain: 'staking',
                        }) && (
                            <RootStack.Screen
                                name='Staking'
                                options={headeredScreen('staking.title')}
                                layout={fullScreenLayout}
                                component={GatedStakingScreen}
                            />
                        )}
                        {!isNativeDiscover &&
                            isAllowed({
                                platform: 'discoverTab',
                                anyChain: 'discover',
                            }) && (
                                <RootStack.Screen
                                    name='DiscoverDetail'
                                    options={headeredScreen(
                                        'asset_details.markets.title',
                                    )}
                                    layout={fullScreenLayout}
                                    getComponent={lazyScreens.DiscoverDetail}
                                />
                            )}
                        {isNativeDiscover &&
                            isAllowed({
                                platform: 'discoverTab',
                                anyChain: 'discover',
                            }) && (
                                <RootStack.Screen
                                    name='DiscoverSearch'
                                    layout={safeAreaLayout}
                                    getComponent={lazyScreens.DiscoverSearch}
                                />
                            )}
                        {isNativeDiscover &&
                            isAllowed({
                                platform: 'discoverTab',
                                anyChain: 'discover',
                            }) && (
                                <RootStack.Screen
                                    name='DiscoverDapps'
                                    options={headeredScreen(
                                        'discover.dapps.title',
                                    )}
                                    layout={fullScreenLayout}
                                    getComponent={lazyScreens.DiscoverDapps}
                                />
                            )}
                        {isNativeDiscover &&
                            isAllowed({
                                platform: 'discoverTab',
                                anyChain: 'discover',
                            }) && (
                                <RootStack.Screen
                                    name='DiscoverNews'
                                    options={headeredScreen(
                                        'discover.news.title',
                                    )}
                                    layout={fullScreenLayout}
                                    getComponent={lazyScreens.DiscoverNews}
                                />
                            )}
                        {isNativeDiscover &&
                            isAllowed({
                                platform: 'discoverTab',
                                anyChain: 'discover',
                            }) && (
                                <RootStack.Screen
                                    name='DiscoverNewsDetail'
                                    options={headeredScreen(
                                        'discover.news.title',
                                    )}
                                    layout={fullScreenLayout}
                                    getComponent={
                                        lazyScreens.DiscoverNewsDetail
                                    }
                                />
                            )}
                        {isNativeDiscover &&
                            isAllowed({
                                platform: 'discoverTab',
                                anyChain: 'discover',
                            }) && (
                                <RootStack.Screen
                                    name='DiscoverAllFavorites'
                                    options={headeredScreen(
                                        'discover.favorites.title',
                                    )}
                                    layout={fullScreenLayout}
                                    getComponent={
                                        lazyScreens.DiscoverAllFavorites
                                    }
                                />
                            )}
                        <RootStack.Screen
                            name='BannersCarouselModal'
                            component={BannersCarouselModalScreen}
                            options={{
                                // A full-screen card sliding up, not a native
                                // modal: iOS presents a modal as its own view
                                // controller above the AutoLockGuard's PIN
                                // overlay, so it stayed tappable while locked.
                                animation: 'slide_from_bottom',
                                headerShown: false,
                            }}
                        />
                        <RootStack.Screen
                            name='GroupTransactionList'
                            layout={fullScreenLayout}
                            component={GroupTransactionListScreen}
                            options={headeredScreen(
                                'transactions.group.group_number',
                            )}
                        />
                        <RootStack.Screen
                            name='TransactionDetails'
                            layout={fullScreenLayout}
                            component={TransactionDetailsScreen}
                            options={headeredScreen(
                                'signing.transactions.details',
                            )}
                        />
                    </>
                )}
            </RootStack.Navigator>
        </NavigationContainer>
    )
}
