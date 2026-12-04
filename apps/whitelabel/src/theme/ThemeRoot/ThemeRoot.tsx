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

import React, { useMemo, type ReactNode } from 'react'
import { useColorScheme } from 'react-native'
import { ThemeProvider } from '@rneui/themed'
import { useBrand } from '../../brand'
import { buildTheme } from '../buildTheme'
import { resolveColorMode } from '../colorMode'

type ThemeRootProps = { children: ReactNode }

export const ThemeRoot = ({ children }: ThemeRootProps) => {
    const brand = useBrand()
    const scheme = useColorScheme()
    const theme = useMemo(
        () => buildTheme(brand, resolveColorMode(brand, scheme)),
        [brand, scheme],
    )

    return <ThemeProvider theme={theme}>{children}</ThemeProvider>
}
