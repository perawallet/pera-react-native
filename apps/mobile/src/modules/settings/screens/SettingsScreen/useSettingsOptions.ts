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

import { useMemo } from 'react'
import { useLanguage } from '@hooks/useLanguage'
import { useIsLanguageSelectionEnabled } from '@hooks/useIsLanguageSelectionEnabled'
import { useIsPasswordManagerEnabled } from '@hooks/useIsPasswordManagerEnabled'
import { config } from '@perawallet/wallet-core-config'
import { useCloudBackupStore } from '@perawallet/wallet-core-backup'
import { useLegacyImportAvailabilityQuery } from '@perawallet/wallet-core-migrate'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { useLanguage } from '@hooks/useLanguage'
import { useCapability } from '@hooks/useCapability'
import { rekeyRequirementFor } from '@hooks/capabilityRequirements'
import { useIsLanguageSelectionEnabled } from '@hooks/useIsLanguageSelectionEnabled'
import { useIsCloudBackupAvailable } from '@hooks/useIsCloudBackupAvailable'
import { routeCapabilities } from '@routes/capabilities'
import { withLanguageParam } from '@modules/webview'
import type { IconName } from '@components/core'
import type { SettingsStackParamsList } from '../../routes'

export const useSettingsOptions = () => {
    const { t } = useLanguage()
    const isLanguageSelectionEnabled = useIsLanguageSelectionEnabled()
    const isPasswordManagerEnabled = useIsPasswordManagerEnabled()

    const settingsOptions = useMemo(
        () =>
            [
                {
                    title: t('settings.main.account_section'),
                    items: [
                        {
                            route: (routeCapabilities.vaultSecuritySettings
                                ? 'VaultSecuritySettings'
                                : 'SecuritySettings') as keyof SettingsStackParamsList,
                            icon: 'shield-check',
                            title: t('settings.main.security_title'),
                        },
                        ...(routeCapabilities.pushNotificationSettings
                            ? [
                                  {
                                      route: 'NotificationsSettings' as keyof SettingsStackParamsList,
                                      icon: 'bell',
                                      title: t(
                                          'settings.main.notifications_title',
                                      ),
                                  },
                              ]
                            : []),
                        // The unified Connections screen (web only) supersedes
                        // the two separate WalletConnect/Connected Sites menu
                        // entries below — when it's on, both are suppressed
                        // regardless of their own capability flags. The
                        // underlying routes/screens are untouched for direct
                        // navigation elsewhere (e.g. a WC pairing flow).
                        ...(routeCapabilities.connectionsSettings
                            ? [
                                  {
                                      route: 'ConnectionsSettings' as keyof SettingsStackParamsList,
                                      icon: 'globe',
                                      title: t(
                                          'settings.main.connections_title',
                                      ),
                                  },
                              ]
                            : routeCapabilities.walletConnectSettings
                              ? [
                                    {
                                        route: 'WalletConnectSettings' as keyof SettingsStackParamsList,
                                        icon: 'wallet-connect',
                                        title: t(
                                            'settings.main.wallet_connect_title',
                                        ),
                                    },
                                ]
                              : []),
                        ...(routeCapabilities.passkeysAutofillSettings
                            ? [
                                  {
                                      route: 'PasskeysSettings' as keyof SettingsStackParamsList,
                                      icon: 'person-key',
                                      title: t('settings.main.passkeys_title'),
                                  },
                              ]
                            : []),
                        ...(isPasswordManagerEnabled
                            ? [
                                  {
                                      route: 'PasswordList' as keyof SettingsStackParamsList,
                                      icon: 'key',
                                      title: t('settings.passwords.title'),
                                  },
                              ]
                            : []),
                        ...(!routeCapabilities.connectionsSettings &&
                        routeCapabilities.dappConnections
                            ? [
                                  {
                                      route: 'ConnectedSites' as keyof SettingsStackParamsList,
                                      icon: 'globe',
                                      title: t(
                                          'settings.main.connected_sites_title',
                                      ),
                                  },
                              ]
                            : []),
                        ...(routeCapabilities.rekeyFlows
                            ? [
                                  {
                                      // Sweeps every signable key for on-chain
                                      // accounts rekeyed to it — the
                                      // account-options action scans one key;
                                      // this is the wallet-wide entry.
                                      action: 'scanRekeyed' as const,
                                      icon: 'magnifying-glass',
                                      title: t(
                                          'settings.main.scan_rekeyed_title',
                                      ),
                                  },
                              ]
                            : []),
                    ],
                },
                {
                    title: t('settings.main.app_preferences_section'),
                    items: [
                        {
                            route: 'CurrencySettings' as keyof SettingsStackParamsList,
                            icon: 'dollar',
                            title: t('settings.main.currency_title'),
                        },
                        {
                            route: 'ThemeSettings' as keyof SettingsStackParamsList,
                            icon: 'moon',
                            title: t('settings.main.theme_title'),
                        },
                        ...(isLanguageSelectionEnabled
                            ? [
                                  {
                                      route: 'LanguageSettings' as keyof SettingsStackParamsList,
                                      icon: 'globe',
                                      title: t('settings.main.language_title'),
                                  },
                              ]
                            : []),
                        {
                            route: 'AdvancedSettings' as keyof SettingsStackParamsList,
                            icon: 'gear',
                            title: t('settings.main.advanced_title'),
                        },
                    ],
                },
                {
                    title: t('settings.main.support_section'),
                    items: [
                        ...(routeCapabilities.storeRating
                            ? [
                                  {
                                      icon: 'star',
                                      title: t('settings.main.rate_title'),
                                  },
                              ]
                            : []),
                        {
                            icon: 'text-document',
                            title: t('settings.main.terms_title'),
                            url: config.termsOfServiceUrl,
                        },
                        {
                            icon: 'text-document',
                            title: t('settings.main.privacy_title'),
                            url: config.privacyPolicyUrl,
                        },
                        ...(routeCapabilities.developerSettings
                            ? [
                                  {
                                      route: 'DeveloperSettings' as keyof SettingsStackParamsList,
                                      icon: 'code',
                                      title: t('settings.main.developer_title'),
                                  },
                              ]
                            : []),
                    ],
                },
            ].filter(section => section.items.length > 0),
        [t, isLanguageSelectionEnabled, isPasswordManagerEnabled],
    )
    const needsCloudBackupConfirmation = useCloudBackupStore(state =>
        state.needsCredentialsConfirmation(),
    )
    const canRekey = useCapability(rekeyRequirementFor(ALGORAND_CHAIN_ID))
    const { isImportAvailable } = useLegacyImportAvailabilityQuery()

    const settingsOptions = useMemo<SettingsOptionSection[]>(() => {
        const connectionsEntriesOf = (): SettingsOptionItem[] => {
            if (routeCapabilities.connectionsSettings) {
                return [
                    {
                        route: 'ConnectionsSettings',
                        icon: 'globe',
                        title: t('settings.main.connections_title'),
                    },
                ]
            }
            if (routeCapabilities.walletConnectSettings) {
                return [
                    {
                        route: 'WalletConnectSettings',
                        icon: 'wallet-connect',
                        title: t('settings.main.wallet_connect_title'),
                    },
                ]
            }
            return []
        }

        const sections: SettingsOptionSection[] = [
            {
                title: t('settings.main.account_section'),
                items: [
                    ...(isCloudBackupAvailable
                        ? [
                              {
                                  route: 'CloudBackupSettings',
                                  icon: 'cloud-check',
                                  title: t('settings.main.cloud_backup_title'),
                                  value: t(
                                      isCloudBackupConfigured
                                          ? 'settings.main.cloud_backup_on'
                                          : 'settings.main.cloud_backup_off',
                                  ),
                                  warning: needsCloudBackupConfirmation
                                      ? t(
                                            'cloud_backup.confirm_credentials.warning',
                                        )
                                      : undefined,
                              } satisfies SettingsOptionItem,
                          ]
                        : []),
                    {
                        route: routeCapabilities.vaultSecuritySettings
                            ? 'VaultSecuritySettings'
                            : 'SecuritySettings',
                        icon: 'shield-check',
                        title: t('settings.main.security_title'),
                    },
                    ...(routeCapabilities.pushNotificationSettings
                        ? [
                              {
                                  route: 'NotificationsSettings',
                                  icon: 'bell',
                                  title: t('settings.main.notifications_title'),
                              } satisfies SettingsOptionItem,
                          ]
                        : []),
                    // The unified Connections screen (web only) supersedes
                    // the two separate WalletConnect/Connected Sites menu
                    // entries below — when it's on, both are suppressed
                    // regardless of their own capability flags. The
                    // underlying routes/screens are untouched for direct
                    // navigation elsewhere (e.g. a WC pairing flow).
                    ...connectionsEntriesOf(),
                    ...(routeCapabilities.passkeysAutofillSettings
                        ? [
                              {
                                  route: 'PasskeysSettings',
                                  icon: 'person-key',
                                  title: t('settings.main.passkeys_title'),
                              } satisfies SettingsOptionItem,
                          ]
                        : []),
                    ...(canRekey
                        ? [
                              {
                                  // Sweeps every signable key for on-chain
                                  // accounts rekeyed to it — the
                                  // account-options action scans one key;
                                  // this is the wallet-wide entry.
                                  action: 'scanRekeyed',
                                  icon: 'magnifying-glass',
                                  title: t('settings.main.scan_rekeyed_title'),
                              } satisfies SettingsOptionItem,
                          ]
                        : []),
                    ...(isImportAvailable
                        ? [
                              {
                                  action: 'importLegacyWallets',
                                  icon: 'wallet-import',
                                  title: t(
                                      'settings.main.import_legacy_wallets_title',
                                  ),
                              } satisfies SettingsOptionItem,
                          ]
                        : []),
                ],
            },
            {
                title: t('settings.main.app_preferences_section'),
                items: [
                    {
                        route: 'CurrencySettings',
                        icon: 'dollar',
                        title: t('settings.main.currency_title'),
                    },
                    {
                        route: 'ThemeSettings',
                        icon: 'moon',
                        title: t('settings.main.theme_title'),
                    },
                    ...(isLanguageSelectionEnabled
                        ? [
                              {
                                  route: 'LanguageSettings',
                                  icon: 'globe',
                                  title: t('settings.main.language_title'),
                              } satisfies SettingsOptionItem,
                          ]
                        : []),
                    {
                        route: 'AdvancedSettings',
                        icon: 'gear',
                        title: t('settings.main.advanced_title'),
                    },
                ],
            },
            {
                title: t('settings.main.support_section'),
                items: [
                    ...(routeCapabilities.storeRating
                        ? [
                              {
                                  icon: 'star',
                                  title: t('settings.main.rate_title'),
                              } satisfies SettingsOptionItem,
                          ]
                        : []),
                    {
                        icon: 'text-document',
                        title: t('settings.main.terms_title'),
                        url: withLanguageParam(
                            config.termsOfServiceUrl,
                            currentLanguage,
                        ),
                    },
                    {
                        icon: 'text-document',
                        title: t('settings.main.privacy_title'),
                        url: withLanguageParam(
                            config.privacyPolicyUrl,
                            currentLanguage,
                        ),
                    },
                    ...(routeCapabilities.developerSettings
                        ? [
                              {
                                  route: 'DeveloperSettings',
                                  icon: 'code',
                                  title: t('settings.main.developer_title'),
                              } satisfies SettingsOptionItem,
                          ]
                        : []),
                ],
            },
        ]

        return sections.filter(section => section.items.length > 0)
    }, [
        t,
        currentLanguage,
        isLanguageSelectionEnabled,
        isCloudBackupAvailable,
        isCloudBackupConfigured,
        needsCloudBackupConfirmation,
        canRekey,
        isImportAvailable,
    ])

    return {
        settingsOptions,
    }
}
