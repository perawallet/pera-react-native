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

import { navigationThemeFor } from '../navigationTheme'
import { buildTheme } from '../buildTheme'
import { brand } from '../../brand'

describe('navigationThemeFor', () => {
    it('maps theme roles onto the navigation colours', () => {
        const theme = buildTheme(brand, 'light')

        const nav = navigationThemeFor(theme)

        expect(nav.dark).toBe(false)
        expect(nav.colors).toMatchObject({
            primary: theme.colors.primary,
            background: theme.colors.background,
            card: theme.colors.surface,
            text: theme.colors.textPrimary,
            border: theme.colors.border,
        })
    })

    it('flags dark mode', () => {
        expect(navigationThemeFor(buildTheme(brand, 'dark')).dark).toBe(true)
    })
})
