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

import { SCREEN_ANIMATION_CONFIG } from '@constants/ui'
import { NavigationHeader } from '@components/NavigationHeader'
import type { NativeStackHeaderProps } from '@react-navigation/native-stack'
import { createAppStackNavigator } from '@routes/createAppStackNavigator'
import { screenListeners } from '@routes/listeners'
import { routeCapabilities } from '@routes/capabilities'
import { useIsPasswordManagerEnabled } from '@hooks/useIsPasswordManagerEnabled'
import { VaultSecuritySettingsScreen } from './vault-security'
import { SettingsScreen } from '@modules/settings/screens/SettingsScreen'
import { SettingsSecurityScreen } from '@modules/security/routes'
import { SettingsNotificationsScreen } from '@modules/settings/screens/SettingsNotificationsScreen/SettingsNotificationsScreen'
import { SettingsPasskeyScreen } from '@modules/settings/screens/SettingsPasskeysScreen'
import { SettingsCurrencyScreen } from '@modules/settings/screens/SettingsCurrencyScreen/SettingsCurrencyScreen'
import { SettingsCurrencyOverviewScreen } from '@modules/settings/screens/SettingsCurrencyOverviewScreen'
import { SettingsThemeScreen } from '@modules/settings/screens/SettingsThemeScreen/SettingsThemeScreen'
import { SettingsLaunchScreen } from '@modules/settings/screens/SettingsLaunchScreen'
import { SettingsAdvancedScreen } from '@modules/settings/screens/SettingsAdvancedScreen'
import { SettingsConfirmationScreen } from '@modules/settings/screens/SettingsConfirmationScreen'
import { SettingsLanguageScreen } from '@modules/settings/screens/SettingsLanguageScreen'
import { fullScreenLayout } from '@layouts/index'
import type { NavigatorScreenParams } from '@react-navigation/native'
import type { Optional } from '@perawallet/wallet-core-shared'
import {
    CloudBackupStackNavigator,
    type CloudBackupStackParamList,
} from '@modules/cloud-backup'
import { ConnectionsSettingsScreen } from '@modules/settings/screens/ConnectionsSettingsScreen'
import { SettingsDeveloperMenuScreen } from '../screens/developer/SettingsDeveloperMenuScreen/SettingsDeveloperMenuScreen'
import { SettingsDeveloperFeatureFlagsScreen } from '../screens/developer/SettingsDeveloperFeatureFlagsScreen/SettingsDeveloperFeatureFlagsScreen'
import { SettingsDeveloperManageCacheScreen } from '../screens/developer/SettingsDeveloperManageCacheScreen'
import { SettingsDeveloperAppIntegrityScreen } from '../screens/developer/SettingsDeveloperAppIntegrityScreen'
import { SettingsDeveloperGalleryScreen } from '../screens/developer/SettingsDeveloperGalleryScreen'
import { GalleryCategoryScreen } from '../screens/developer/GalleryCategoryScreen'
import { GalleryComponentPreviewScreen } from '../screens/developer/GalleryComponentPreviewScreen'
import { SettingsDeveloperMigrationViewerScreen } from '../screens/developer/SettingsDeveloperMigrationViewerScreen'
import { SettingsDeveloperMigrationInfoScreen } from '../screens/developer/SettingsDeveloperMigrationInfoScreen'
import { SettingsDeveloperMigrationSimulatorScreen } from '../screens/developer/SettingsDeveloperMigrationSimulatorScreen'
import { SettingsDeveloperKeystoreMigrationsScreen } from '../screens/developer/SettingsDeveloperKeystoreMigrationsScreen'
import {
    AddPasswordScreen,
    EditPasswordScreen,
    PasswordListScreen,
    ViewPasswordScreen,
} from '@modules/passwords'

import {
    DeveloperSettingsStackNavigator,
    type DeveloperSettingsStackParamsList,
} from './DeveloperSettingsStackNavigator'
import {
    WalletConnectSettingsStackNavigator,
    type WalletConnectSettingsStackParamsList,
} from './WalletConnectSettingsStackNavigator'

export type DeveloperSettingsStackParamsList = {
    DeveloperSettingsHome: undefined
    NodeSettings: undefined
    DevMenu: undefined
    FeatureFlags: undefined
    ManageCache: undefined
    AppIntegrity: undefined
    Gallery: undefined
    GalleryCategory: { categoryId: GalleryCategoryId }
    GalleryPreview: { entryId: string }
    MigrationViewer: undefined
    MigrationInfo: undefined
    MigrationSimulator: undefined
    KeystoreMigrations: undefined
}

const DeveloperSettingsStack =
    createAppStackNavigator<DeveloperSettingsStackParamsList>()

const DeveloperSettingsStackNavigator = () => {
    return (
        <DeveloperSettingsStack.Navigator
            initialRouteName='DeveloperSettingsHome'
            screenOptions={{
                headerShown: true,
                header: (props: NativeStackHeaderProps) => (
                    <NavigationHeader {...props} />
                ),
                ...SCREEN_ANIMATION_CONFIG,
            }}
            screenListeners={screenListeners}
            layout={fullScreenLayout}
        >
            <DeveloperSettingsStack.Screen
                name='DeveloperSettingsHome'
                options={{
                    title: 'screens.developer_settings',
                }}
                component={SettingsDeveloperScreen}
            />
            <DeveloperSettingsStack.Screen
                name='NodeSettings'
                options={{
                    title: 'screens.node_settings',
                }}
                component={SettingsDeveloperNodeSettingsScreen}
            />
            <DeveloperSettingsStack.Screen
                name='DevMenu'
                options={{
                    title: 'screens.developer_menu',
                }}
                component={SettingsDeveloperMenuScreen}
            />
            <DeveloperSettingsStack.Screen
                name='FeatureFlags'
                options={{
                    title: 'screens.feature_flags',
                }}
                component={SettingsDeveloperFeatureFlagsScreen}
            />
            <DeveloperSettingsStack.Screen
                name='ManageCache'
                options={{
                    title: 'screens.manage_cache',
                }}
                component={SettingsDeveloperManageCacheScreen}
            />
            <DeveloperSettingsStack.Screen
                name='AppIntegrity'
                options={{
                    title: 'screens.app_integrity',
                }}
                component={SettingsDeveloperAppIntegrityScreen}
            />
            <DeveloperSettingsStack.Screen
                name='Gallery'
                options={{
                    title: 'Screen Gallery',
                }}
                component={SettingsDeveloperGalleryScreen}
            />
            <DeveloperSettingsStack.Screen
                name='GalleryCategory'
                options={{ title: 'UI Catalog' }}
                component={GalleryCategoryScreen}
            />
            <DeveloperSettingsStack.Screen
                name='GalleryPreview'
                options={{ title: 'Preview' }}
                component={GalleryComponentPreviewScreen}
            />
            <DeveloperSettingsStack.Screen
                name='MigrationViewer'
                options={{
                    title: 'Migration Viewer',
                }}
                component={SettingsDeveloperMigrationViewerScreen}
            />
            <DeveloperSettingsStack.Screen
                name='MigrationInfo'
                options={{
                    title: 'Migration reference',
                }}
                component={SettingsDeveloperMigrationInfoScreen}
            />
            <DeveloperSettingsStack.Screen
                name='MigrationSimulator'
                options={{
                    title: 'Migration simulator',
                }}
                component={SettingsDeveloperMigrationSimulatorScreen}
            />
            <DeveloperSettingsStack.Screen
                name='KeystoreMigrations'
                options={{
                    title: 'Keystore Migrations',
                }}
                component={SettingsDeveloperKeystoreMigrationsScreen}
            />
        </DeveloperSettingsStack.Navigator>
    )
}

export type WalletConnectSettingsStackParamsList = {
    WalletConnectSettingsHome: undefined
    WalletConnectSettingsDetails: { session: WalletConnectConnection }
}

const WalletConnectSettingsStack =
    createAppStackNavigator<WalletConnectSettingsStackParamsList>()

const WalletConnectSettingsStackNavigator = () => {
    return (
        <WalletConnectSettingsStack.Navigator
            initialRouteName='WalletConnectSettingsHome'
            screenOptions={{
                headerShown: true,
                header: (props: NativeStackHeaderProps) => (
                    <NavigationHeader {...props} />
                ),
                ...SCREEN_ANIMATION_CONFIG,
            }}
            screenListeners={screenListeners}
            layout={fullScreenLayout}
        >
            <WalletConnectSettingsStack.Screen
                name='WalletConnectSettingsHome'
                options={{
                    title: 'screens.wallet_connect',
                }}
                component={SettingsWalletConnectScreen}
            />
            <WalletConnectSettingsStack.Screen
                name='WalletConnectSettingsDetails'
                options={{
                    title: 'screens.wallet_connect_details',
                }}
                component={SettingsWalletConnectDetailsScreen}
            />
        </WalletConnectSettingsStack.Navigator>
    )
}

export type SettingsStackParamsList = {
    SettingsHome: undefined
    CloudBackupSettings: NavigatorScreenParams<CloudBackupStackParamList>
    SecuritySettings: undefined
    VaultSecuritySettings: undefined
    NotificationsSettings: undefined
    WalletConnectSettings: Optional<
        NavigatorScreenParams<WalletConnectSettingsStackParamsList>
    >
    PasskeysSettings: undefined
    PasswordList: undefined
    AddPassword: undefined
    EditPassword: { id: string }
    ViewPassword: { id: string }
    ConnectedSites: undefined
    ConnectionsSettings: undefined
    CurrencySettings: undefined
    MainCurrencySettings: undefined
    ThemeSettings: undefined
    AdvancedSettings: undefined
    LaunchSettings: undefined
    ConfirmationSettings: undefined
    LanguageSettings: undefined
    DeveloperSettings: NavigatorScreenParams<DeveloperSettingsStackParamsList>
}

const SettingsStack = createAppStackNavigator()

export const SettingsStackNavigator = () => {
    const isPasswordManagerEnabled = useIsPasswordManagerEnabled()

    return (
        <SettingsStack.Navigator
            initialRouteName='SettingsHome'
            screenOptions={{
                headerShown: true,
                header: (props: NativeStackHeaderProps) => (
                    <NavigationHeader {...props} />
                ),
                ...SCREEN_ANIMATION_CONFIG,
            }}
            screenListeners={screenListeners}
            layout={fullScreenLayout}
        >
            <SettingsStack.Screen
                name='SettingsHome'
                options={{
                    title: 'screens.settings',
                }}
                component={SettingsScreen}
            />
            <SettingsStack.Screen
                name='CloudBackupSettings'
                options={{
                    title: 'screens.cloud_backup',
                    // The nested navigator draws its own headers.
                    headerShown: false,
                }}
                component={CloudBackupStackNavigator}
            />
            <SettingsStack.Screen
                name='SecuritySettings'
                options={{
                    title: 'screens.security',
                }}
                component={SettingsSecurityScreen}
            />
            {routeCapabilities.vaultSecuritySettings &&
                VaultSecuritySettingsScreen && (
                    <SettingsStack.Screen
                        name='VaultSecuritySettings'
                        options={{
                            title: 'screens.security',
                        }}
                        component={VaultSecuritySettingsScreen}
                    />
                )}
            {routeCapabilities.pushNotificationSettings && (
                <SettingsStack.Screen
                    name='NotificationsSettings'
                    options={{
                        title: 'screens.notifications',
                    }}
                    component={SettingsNotificationsScreen}
                />
            )}
            {routeCapabilities.walletConnectSettings && (
                <SettingsStack.Screen
                    name='WalletConnectSettings'
                    options={{
                        title: 'screens.wallet_connect',
                        headerShown: false,
                    }}
                    component={WalletConnectSettingsStackNavigator}
                />
            )}
            {routeCapabilities.passkeysAutofillSettings && (
                <SettingsStack.Screen
                    name='PasskeysSettings'
                    options={{
                        title: 'screens.passkeys',
                    }}
                    component={SettingsPasskeyScreen}
                />
            )}
            {isPasswordManagerEnabled && (
                <SettingsStack.Screen
                    name='PasswordList'
                    options={{ title: 'settings.passwords.title' }}
                    component={PasswordListScreen}
                />
            )}
            {isPasswordManagerEnabled && (
                <SettingsStack.Screen
                    name='AddPassword'
                    options={{ title: 'settings.passwords.add_action' }}
                    component={AddPasswordScreen}
                />
            )}
            {isPasswordManagerEnabled && (
                <SettingsStack.Screen
                    name='EditPassword'
                    options={{ title: 'settings.passwords.edit_action' }}
                    component={EditPasswordScreen}
                />
            )}
            {isPasswordManagerEnabled && (
                <SettingsStack.Screen
                    name='ViewPassword'
                    options={{ title: 'settings.passwords.title' }}
                    component={ViewPasswordScreen}
                />
            )}
            {routeCapabilities.dappConnections && (
                <SettingsStack.Screen
                    name='ConnectedSites'
                    options={{
                        title: 'screens.connected_sites',
                    }}
                    component={ConnectedSitesScreen}
                />
            )}
            {routeCapabilities.connectionsSettings && (
                <SettingsStack.Screen
                    name='ConnectionsSettings'
                    options={{
                        title: 'screens.connections',
                    }}
                    component={ConnectionsSettingsScreen}
                />
            )}
            <SettingsStack.Screen
                name='CurrencySettings'
                options={{
                    title: 'screens.currency',
                }}
                component={SettingsCurrencyOverviewScreen}
            />
            <SettingsStack.Screen
                name='MainCurrencySettings'
                options={{
                    title: 'settings.currency.title',
                }}
                component={SettingsCurrencyScreen}
            />
            <SettingsStack.Screen
                name='ThemeSettings'
                options={{
                    title: 'screens.theme',
                }}
                component={SettingsThemeScreen}
            />
            <SettingsStack.Screen
                name='AdvancedSettings'
                options={{
                    title: 'screens.advanced_preferences',
                }}
                component={SettingsAdvancedScreen}
            />
            <SettingsStack.Screen
                name='LaunchSettings'
                options={{
                    title: 'screens.launch_settings',
                }}
                component={SettingsLaunchScreen}
            />
            <SettingsStack.Screen
                name='ConfirmationSettings'
                options={{
                    title: 'screens.confirmation_action',
                }}
                component={SettingsConfirmationScreen}
            />
            <SettingsStack.Screen
                name='LanguageSettings'
                options={{
                    title: 'screens.language',
                }}
                component={SettingsLanguageScreen}
            />
            <SettingsStack.Screen
                name='DeveloperSettings'
                options={{
                    title: 'screens.developer_settings',
                    headerShown: false,
                }}
                component={DeveloperSettingsStackNavigator}
            />
        </SettingsStack.Navigator>
    )
}
