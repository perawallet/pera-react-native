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

export const useStyles = makeStyles(theme => ({
    container: {
        alignSelf: 'center',
    },
    // RN sizes are border-box, so the ring wraps the disc rather than bordering it.
    badgeRing: {
        position: 'absolute',
        right: 0,
        bottom: 0,
        borderRadius: theme.borderRadius.full,
        borderWidth: theme.borders.md,
        borderColor: theme.colors.background,
    },
    badgeDisc: {
        width: theme.spacing.xl,
        height: theme.spacing.xl,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: theme.borderRadius.full,
        backgroundColor: theme.colors.buttonPrimaryBg,
    },
}))
