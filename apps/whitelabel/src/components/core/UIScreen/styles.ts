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

type StyleProps = { top: number; bottom: number }

export const useStyles = makeStyles((theme, { top, bottom }: StyleProps) => ({
    screen: {
        flex: 1,
        backgroundColor: theme.colors.background,
        paddingTop: top,
    },
    header: {
        minHeight: theme.controlHeight.md,
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: theme.spacing.lg,
    },
    title: {
        flex: 1,
    },
    headerSide: {
        width: theme.controlHeight.md,
    },
    headerRight: {
        alignItems: 'flex-end',
    },
    body: {
        flex: 1,
    },
    content: {
        padding: theme.spacing.lg,
        gap: theme.spacing.md,
    },
    footer: {
        padding: theme.spacing.lg,
        paddingBottom: theme.spacing.lg + bottom,
        gap: theme.spacing.md,
    },
}))
