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
import { logger } from '@perawallet/wallet-core-shared'

// Signed: a geo-restricted country gets one synthetic banner whose id is a
// random negative integer, new on every request. Ids past 2^53 arrive as
// strings from the precision-safe JSON parser.
const bannerIdSchema = z
    .union([z.number().int(), z.string().regex(/^-?\d+$/)])
    .transform(value => String(value))

export const bannerTypeResponseSchema = z.enum([
    'generic',
    'governance',
    'staking',
    'card',
    'retail',
])

export const bannerAutoOpenModeResponseSchema = z.enum(['select', 'force'])

export const bannerResponseSchema = z.object({
    id: bannerIdSchema,
    type: bannerTypeResponseSchema.catch('generic'),
    title: z.string().nullable().optional(),
    subtitle: z.string().nullable().optional(),
    button_label: z.string().nullable().optional(),
    button_url: z.string().nullable().optional(),
    button_web_url: z.string().nullable().optional(),
    is_button_url_external: z.boolean().optional().default(false),
    // Forward-compatible: backend may not send these yet. `.catch(null)` keeps
    // forward-compat for any new mode value the server might add later.
    auto_open_mode: bannerAutoOpenModeResponseSchema
        .nullable()
        .optional()
        .catch(null),
    background_image: z.string().nullable().optional(),
})

export const bannerListResponseSchema = z.object({
    count: z.number().optional(),
    results: z.array(bannerResponseSchema),
})

const bannerListEnvelopeSchema = z.object({
    count: z.number().optional(),
    results: z.array(z.unknown()),
})

export type BannerResponse = z.infer<typeof bannerResponseSchema>
export type BannerListResponse = z.infer<typeof bannerListResponseSchema>

// The list refetches often, so each distinct problem is reported once per
// session rather than on every fetch.
const reportedBannerIssues = new Set<string>()

/**
 * Drops only the banners that fail validation, so one bad banner can't hide
 * the rest. Mirrors `parseTransactionHistoryResponse`;
 * {@link bannerListResponseSchema} stays strict for mock fixtures.
 */
export const parseBannerListResponse = (
    response: unknown,
): BannerListResponse => {
    const envelope = bannerListEnvelopeSchema.parse(response)

    const results: BannerResponse[] = []
    for (const item of envelope.results) {
        const parsed = bannerResponseSchema.safeParse(item)
        if (parsed.success) {
            results.push(parsed.data)
            continue
        }
        const issues = parsed.error.issues.map(
            issue => `${issue.path.join('.') || '(root)'}: ${issue.message}`,
        )
        const signature = issues.join('\n')
        if (!reportedBannerIssues.has(signature)) {
            reportedBannerIssues.add(signature)
            logger.error('Dropping unparseable banner', { issues })
        }
    }

    return { ...envelope, results }
}
