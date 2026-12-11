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

import { makeStyles } from '@rneui/themed'
import bootsplashManifest from '@assets/bootsplash/manifest.json'

const LOGO_SIZE = bootsplashManifest.logo.width

export const useStyles = makeStyles(theme => ({
    container: {
        flex: 1,
        // Read from the manifest so there is no seam at the native-to-JS hand-off.
        backgroundColor: bootsplashManifest.background,
    },
    logoLayer: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        alignItems: 'center',
        justifyContent: 'center',
    },
    logo: {
        width: LOGO_SIZE,
        height: LOGO_SIZE,
    },
    footer: {
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: theme.spacing['3xl'],
        alignItems: 'center',
        gap: theme.spacing.md,
        paddingHorizontal: theme.spacing.xl,
    },
    footerMessage: {
        textAlign: 'center',
        color: theme.colors.bootsplashContent,
    },
    failedWallets: {
        alignSelf: 'stretch',
        flexGrow: 0,
        // lanekeep-ignore-next-line pera/no-numeric-sizes reason: room for about four wallet names before the list scrolls, in the absolute footer
        maxHeight: theme.spacing['3xl'] * 3,
    },
    continueButton: {
        alignSelf: 'stretch',
    },
}))
