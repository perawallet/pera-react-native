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
    createNativeStackNavigator,
    type NativeStackHeaderProps,
} from '@react-navigation/native-stack'

import { SCREEN_ANIMATION_CONFIG } from '@constants/ui'
import { NavigationHeader } from '@components/NavigationHeader'
import { fullScreenLayout } from '@layouts/index'
import { screenListeners } from '@routes/listeners'
import { CloudBackupIntroScreen } from '../screens/CloudBackupIntroScreen'
import { CloudBackupScreen } from '../screens/CloudBackupScreen'
import { CloudBackupSetupScreen } from '../screens/CloudBackupSetupScreen'
import { CloudBackupVerifyScreen } from '../screens/CloudBackupVerifyScreen'
import { CloudBackupStoreEncryptionKeyScreen } from '../screens/CloudBackupStoreEncryptionKeyScreen'
import { CloudBackupOverviewScreen } from '../screens/CloudBackupOverviewScreen'
import { CloudBackupConfirmCredentialsScreen } from '../screens/CloudBackupConfirmCredentialsScreen'
import { CloudBackupAccountsScreen } from '../screens/CloudBackupAccountsScreen'
import { CloudBackupAccountsReviewScreen } from '../screens/CloudBackupAccountsReviewScreen'
import { CloudBackupContactsScreen } from '../screens/CloudBackupContactsScreen'
import { CloudBackupContactsReviewScreen } from '../screens/CloudBackupContactsReviewScreen'
import { CloudBackupPasskeysScreen } from '../screens/CloudBackupPasskeysScreen'
import { CloudBackupPasskeysReviewScreen } from '../screens/CloudBackupPasskeysReviewScreen'
import { CloudBackupRestorePassphraseScreen } from '../screens/CloudBackupRestorePassphraseScreen'
import { CloudBackupRestoreEncryptionKeyScreen } from '../screens/CloudBackupRestoreEncryptionKeyScreen'
import { CloudBackupRestoreScanScreen } from '../screens/CloudBackupRestoreScanScreen'
import { CloudBackupSyncDevicesScreen } from '../screens/CloudBackupSyncDevicesScreen'
import { useCloudBackupInitialRoute } from '../hooks/useCloudBackupInitialRoute'
import type { CloudBackupStackParamList } from './types'
import { CloudBackupRestoreSelectAccountsRoute } from './CloudBackupRestoreSelectAccountsRoute'
import { CloudBackupCloseButton } from './CloudBackupCloseButton'

export type { CloudBackupStackParamList } from './types'

const CloudBackupStack = createNativeStackNavigator<CloudBackupStackParamList>()

export const CloudBackupStackNavigator = () => {
    const initialRouteName = useCloudBackupInitialRoute()

    return (
        <CloudBackupStack.Navigator
            initialRouteName={initialRouteName}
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
            <CloudBackupStack.Screen
                name='CloudBackupIntro'
                options={{
                    headerShown: false,
                }}
                component={CloudBackupIntroScreen}
            />
            <CloudBackupStack.Screen
                name='CloudBackupHome'
                options={{
                    title: '',
                }}
                component={CloudBackupScreen}
            />
            <CloudBackupStack.Screen
                name='CloudBackupSetup'
                options={{
                    title: 'cloud_backup.setup.title',
                    headerLeft: () => <CloudBackupCloseButton />,
                }}
                component={CloudBackupSetupScreen}
            />
            <CloudBackupStack.Screen
                name='CloudBackupVerify'
                options={{
                    title: 'cloud_backup.verify.title',
                }}
                component={CloudBackupVerifyScreen}
            />
            <CloudBackupStack.Screen
                name='CloudBackupStoreEncryptionKey'
                options={{
                    title: 'cloud_backup.store_encryption_key.title',
                }}
                component={CloudBackupStoreEncryptionKeyScreen}
            />
            <CloudBackupStack.Screen
                name='CloudBackupOverview'
                options={{
                    title: 'cloud_backup.overview.title',
                }}
                component={CloudBackupOverviewScreen}
            />
            <CloudBackupStack.Screen
                name='CloudBackupSyncDevices'
                options={{
                    title: '',
                }}
                component={CloudBackupSyncDevicesScreen}
            />
            <CloudBackupStack.Screen
                name='CloudBackupConfirmCredentials'
                options={{
                    title: 'cloud_backup.confirm_credentials.title',
                }}
                component={CloudBackupConfirmCredentialsScreen}
            />
            <CloudBackupStack.Screen
                name='CloudBackupAccounts'
                options={{
                    title: 'cloud_backup.accounts.title',
                }}
                component={CloudBackupAccountsScreen}
            />
            <CloudBackupStack.Screen
                name='CloudBackupAccountsReview'
                options={{
                    title: 'cloud_backup.accounts.review_title',
                }}
                component={CloudBackupAccountsReviewScreen}
            />
            <CloudBackupStack.Screen
                name='CloudBackupContacts'
                options={{
                    title: 'cloud_backup.contacts.title',
                }}
                component={CloudBackupContactsScreen}
            />
            <CloudBackupStack.Screen
                name='CloudBackupContactsReview'
                options={{
                    title: 'cloud_backup.contacts.review_title',
                }}
                component={CloudBackupContactsReviewScreen}
            />
            <CloudBackupStack.Screen
                name='CloudBackupPasskeys'
                options={{
                    title: 'cloud_backup.passkeys.title',
                }}
                component={CloudBackupPasskeysScreen}
            />
            <CloudBackupStack.Screen
                name='CloudBackupPasskeysReview'
                options={{
                    title: 'cloud_backup.passkeys.review_title',
                }}
                component={CloudBackupPasskeysReviewScreen}
            />
            <CloudBackupStack.Screen
                name='CloudBackupRestorePassphrase'
                options={{
                    title: '',
                }}
                component={CloudBackupRestorePassphraseScreen}
            />
            <CloudBackupStack.Screen
                name='CloudBackupRestoreEncryptionKey'
                options={{
                    title: '',
                }}
                component={CloudBackupRestoreEncryptionKeyScreen}
            />
            <CloudBackupStack.Screen
                name='CloudBackupRestoreScan'
                options={{
                    title: '',
                }}
                component={CloudBackupRestoreScanScreen}
            />
            <CloudBackupStack.Screen
                name='CloudBackupRestoreSelectAccounts'
                options={{
                    title: '',
                }}
                component={CloudBackupRestoreSelectAccountsRoute}
            />
        </CloudBackupStack.Navigator>
    )
}

// Restore screens the onboarding import flow mounts in its own stack.
export { CloudBackupRestorePassphraseScreen } from '../screens/CloudBackupRestorePassphraseScreen'
export { CloudBackupRestoreSelectAccountsScreen } from '../screens/CloudBackupRestoreSelectAccountsScreen'
export {
    CloudBackupRestoreEncryptionKeyScreen,
    CloudBackupRestoreScanScreen,
    CloudBackupRestoreSelectAccountsRoute,
}
