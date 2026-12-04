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

import { z } from 'zod'
import type { BrandConfig } from './types'

const color = z.string().regex(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/)

const palette = z.object({
    background: color,
    surface: color,
    surfaceRaised: color,
    textPrimary: color,
    textSecondary: color,
    textMuted: color,
    primary: color,
    onPrimary: color,
    positive: color,
    negative: color,
    warning: color,
    border: color,
    overlay: color,
})

const radius = z.number().nonnegative()

export const brandSchema = z.object({
    id: z.string().min(1),
    displayName: z.string().min(1),
    ios: z.object({ bundleId: z.string().min(1) }),
    android: z.object({ package: z.string().min(1) }),
    theme: z
        .object({
            palette: z.object({ light: palette, dark: palette.optional() }),
            appearance: z.enum(['light', 'dark']).optional(),
            typography: z.object({
                fontFamily: z.object({
                    regular: z.string().optional(),
                    medium: z.string().optional(),
                    bold: z.string().optional(),
                }),
                fontFiles: z.array(z.string()).optional(),
            }),
            radius: z.object({
                sm: radius,
                md: radius,
                lg: radius,
                pill: radius,
            }),
            spacingUnit: z.number().positive(),
        })
        .refine(theme => theme.appearance !== 'dark' || theme.palette.dark, {
            message: 'appearance "dark" needs palette.dark',
            path: ['appearance'],
        }),
    // Validated against ChainId by the BrandConfig type at the brand file, not here.
    chains: z.array(z.string().min(1)).nonempty(),
    links: z.object({
        terms: z.string().min(1),
        privacy: z.string().min(1),
        support: z.string().min(1),
    }),
    termsVersion: z.string().min(1),
    locales: z.array(z.string().min(1)).nonempty(),
})

export const defineBrand = (config: BrandConfig): BrandConfig => config

export const parseBrand = (input: unknown): BrandConfig => {
    const result = brandSchema.safeParse(input)
    if (result.success) {
        return result.data as BrandConfig
    }
    const id =
        typeof input === 'object' && input !== null && 'id' in input
            ? String(input.id)
            : 'unknown'
    const issues = result.error.issues
        .map(issue => `${issue.path.join('.')}: ${issue.message}`)
        .join('; ')
    throw new Error(`Invalid brand "${id}": ${issues}`)
}
