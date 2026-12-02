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
import type { UIBannerTone } from './UIBanner'

type StyleProps = { tone: UIBannerTone }

export const useStyles = makeStyles((theme, { tone }: StyleProps) => {
    const accent: Record<UIBannerTone, string> = {
        info: theme.colors.primary,
        warning: theme.colors.warning,
        negative: theme.colors.negative,
    }
    return {
        banner: {
            flexDirection: 'row',
            gap: theme.spacing.md,
            padding: theme.spacing.md,
            borderRadius: theme.radius.md,
            borderWidth: 1,
            borderColor: accent[tone],
            backgroundColor: theme.colors.surface,
        },
        text: {
            flex: 1,
            gap: theme.spacing.xs,
            alignItems: 'flex-start',
        },
    }
})
