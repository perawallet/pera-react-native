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

import type { TextStyle } from 'react-native'
import type { BrandConfig } from '../brand/types'

export type TextVariant =
    | 'display'
    | 'title'
    | 'heading'
    | 'body'
    | 'bodyStrong'
    | 'caption'
    | 'label'

type Scale = { fontSize: number; lineHeight: number }

const SCALE: Record<TextVariant, Scale> = {
    display: { fontSize: 34, lineHeight: 40 },
    title: { fontSize: 28, lineHeight: 34 },
    heading: { fontSize: 20, lineHeight: 26 },
    body: { fontSize: 16, lineHeight: 22 },
    bodyStrong: { fontSize: 16, lineHeight: 22 },
    caption: { fontSize: 13, lineHeight: 18 },
    label: { fontSize: 12, lineHeight: 16 },
}

const FAMILY_KEY: Record<TextVariant, 'regular' | 'medium' | 'bold'> = {
    display: 'bold',
    title: 'bold',
    heading: 'bold',
    body: 'regular',
    bodyStrong: 'bold',
    caption: 'regular',
    label: 'medium',
}

export const buildTypography = (
    families: BrandConfig['theme']['typography']['fontFamily'],
): Record<TextVariant, TextStyle> =>
    Object.fromEntries(
        (Object.keys(SCALE) as TextVariant[]).map(variant => [
            variant,
            { ...SCALE[variant], fontFamily: families[FAMILY_KEY[variant]] },
        ]),
    ) as Record<TextVariant, TextStyle>
