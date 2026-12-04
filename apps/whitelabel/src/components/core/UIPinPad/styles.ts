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

export const useStyles = makeStyles(theme => {
    const dot = {
        width: theme.sizes.pinDot,
        height: theme.sizes.pinDot,
        borderRadius: theme.radius.pill,
        borderWidth: theme.borders.sm,
        borderColor: theme.colors.primary,
    }
    return {
        container: {
            alignItems: 'center',
            gap: theme.spacing.md,
        },
        dots: {
            flexDirection: 'row',
            gap: theme.spacing.md,
            marginBottom: theme.spacing.xl,
        },
        dot,
        dotFilled: {
            ...dot,
            backgroundColor: theme.colors.primary,
        },
        row: {
            flexDirection: 'row',
            gap: theme.spacing.xl,
        },
        key: {
            width: theme.controlHeight.lg + theme.spacing.md,
            height: theme.controlHeight.lg + theme.spacing.md,
            borderRadius: theme.radius.pill,
            alignItems: 'center',
            justifyContent: 'center',
        },
    }
})
