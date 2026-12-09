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
import type { UIButtonVariant } from './UIButton'

type StyleProps = { variant: UIButtonVariant; isInactive: boolean }

const INACTIVE_OPACITY = 0.5

export const useStyles = makeStyles(
    (theme, { variant, isInactive }: StyleProps) => {
        const background: Record<UIButtonVariant, string> = {
            primary: theme.colors.primary,
            secondary: theme.colors.surfaceRaised,
            ghost: 'transparent',
            destructive: theme.colors.negative,
        }
        return {
            button: {
                minHeight: theme.controlHeight.lg,
                paddingHorizontal: theme.spacing.lg,
                borderRadius: theme.radius.md,
                backgroundColor: background[variant],
                // The raised fill can equal the screen background, so the
                // border is what makes a secondary button read as one.
                borderWidth: variant === 'secondary' ? theme.borders.sm : 0,
                borderColor: theme.colors.border,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: theme.spacing.sm,
                opacity: isInactive ? INACTIVE_OPACITY : 1,
            },
        }
    },
)
