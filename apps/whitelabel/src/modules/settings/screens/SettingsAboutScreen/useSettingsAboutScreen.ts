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

import { Linking } from 'react-native'
import { nativeApplicationVersion, nativeBuildVersion } from 'expo-application'
import { i18nKey, type I18nKey } from '@perawallet/wallet-core-chain-contract'
import { logger } from '@perawallet/wallet-core-shared'
import { useBrand } from '../../../../brand'

type AboutLink = { key: string; label: I18nKey; open: () => void }

type UseSettingsAboutScreenResult = {
    appName: string
    version: string
    build: string
    links: AboutLink[]
}

const openUrl = (url: string) => () => {
    // oxlint-disable-next-line pera/no-unvalidated-open-url -- build-time brand config
    Linking.openURL(url).catch(error => {
        logger.warn('Unable to open link', { error })
    })
}

export const useSettingsAboutScreen = (): UseSettingsAboutScreenResult => {
    const { displayName, links } = useBrand()

    return {
        appName: displayName,
        version: nativeApplicationVersion ?? '',
        build: nativeBuildVersion ?? '',
        links: [
            {
                key: 'support',
                label: i18nKey('settings.about.support'),
                open: openUrl(links.support),
            },
            {
                key: 'terms',
                label: i18nKey('settings.about.terms'),
                open: openUrl(links.terms),
            },
            {
                key: 'privacy',
                label: i18nKey('settings.about.privacy'),
                open: openUrl(links.privacy),
            },
        ],
    }
}
