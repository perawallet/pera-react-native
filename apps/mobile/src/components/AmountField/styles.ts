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
import { getTypography } from '@theme/typography'

type StyleProps = {
    variant: 'plain' | 'card'
    amountSize: 'h1' | 'h2'
}

export const useStyles = makeStyles(
    (theme, { variant, amountSize }: StyleProps) => ({
        container:
            variant === 'plain'
                ? {
                      paddingHorizontal: theme.spacing.xl,
                      paddingTop: theme.spacing.md,
                  }
                : {
                      backgroundColor: theme.colors.layerGrayLighter,
                      borderRadius: theme.spacing.xl,
                      paddingHorizontal: theme.spacing.xl,
                      paddingTop: theme.spacing.xl,
                      paddingBottom: theme.spacing.md,
                  },
        headerRow: {
            flexDirection: 'row',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: theme.spacing.sm,
            marginBottom: theme.spacing.sm,
        },
        label: {
            color: theme.colors.textGray,
            flexShrink: 0,
        },
        inputRow: {
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: theme.spacing.md,
        },
        amountContainer: {
            flex: 1,
            minHeight: getTypography(theme, amountSize).lineHeight,
            justifyContent: 'center',
        },
        // Capped on the row's direct child: a percentage on the button itself
        // resolves against any content-sized wrapper around it and crushes it.
        selectorContainer: {
            flexShrink: 1,
            minWidth: 0,
            maxWidth: '49%',
            alignItems: 'flex-end',
        },
        // Holds the row while the fiat line loads or is hidden, so the cards below don't move.
        fiatValueContainer: {
            minHeight: getTypography(theme, 'body').lineHeight,
            justifyContent: 'center',
        },
    }),
)
