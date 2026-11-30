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
import { Platform } from 'react-native'
import type { EmptyViewPlacement } from './EmptyView'

// PWText disables Android's font padding globally, which clips glyph descenders
// (g, y, p) on the final line of a multi-line/centered message. Re-enable it
// for the empty-state text so descenders aren't cut off. Computed inside
// `makeStyles` (render time) rather than at module scope so importing this file
// never evaluates `Platform.select` at import time.
type EmptyViewStylesProps = { placement: EmptyViewPlacement }

export const useStyles = makeStyles(
    (theme, { placement }: EmptyViewStylesProps) => {
        const isCompact = placement === 'sheet' || placement === 'inline'
        const gutter = {
            screen: theme.spacing.xl,
            tab: theme.spacing.xl,
            sheet: theme.spacing.lg,
            inline: 0,
        }[placement]
        // No key at all for 'screen': a `paddingVertical: 0` would beat a
        // caller's own `padding` in the flattened style.
        const paddingVertical = {
            screen: undefined,
            tab: theme.spacing.xl,
            sheet: theme.spacing.xl,
            inline: theme.spacing.lg,
        }[placement]
        const circle = isCompact ? theme.spacing['3xl'] : theme.spacing['4xl']
        const circleRadius = isCompact ? theme.spacing.xl : theme.spacing.xxl
        const illustrationSize = isCompact
            ? theme.spacing['4xl']
            : theme.spacing['5xl']

        return {
            container: {
                ...(isCompact ? undefined : { flex: 1 }),
                paddingHorizontal: gutter,
                ...(paddingVertical === undefined
                    ? undefined
                    : { paddingVertical }),
                width: '100%',
                minWidth: 0,
            },
            content: {
                ...(isCompact ? undefined : { flex: 1 }),
                alignItems: 'center',
                justifyContent: 'center',
                gap: isCompact ? theme.spacing.lg : theme.spacing.xl,
                width: '100%',
                minWidth: 0,
            },
            iconContainer: {
                width: circle,
                height: circle,
                justifyContent: 'center',
                alignItems: 'center',
                borderRadius: circleRadius,
                backgroundColor: theme.colors.layerGrayLighter,
            },
            illustrationContainer: {
                width: illustrationSize,
                height: illustrationSize,
                justifyContent: 'center',
                alignItems: 'center',
            },
            text: {
                color: theme.colors.textMain,
                textAlign: 'center',
                width: '100%',
                minWidth: 0,
                ...Platform.select({ android: { includeFontPadding: true } }),
            },
            titleText: {
                color: theme.colors.textMain,
                textAlign: 'center',
                width: '100%',
                minWidth: 0,
                ...Platform.select({ android: { includeFontPadding: true } }),
            },
        } as const
    },
)
