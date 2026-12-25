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
import { uint64IdSchema } from '@perawallet/wallet-core-shared'
import { AlgorandCollectibleStandard } from '../collectible'

const collectibleTraitSchema = z.object({
    display_name: z.string().optional(),
    display_value: z.string(),
})

const collectibleMediaSchema = z.object({
    type: z.enum(['image', 'video', 'audio', 'model', 'mixed', 'unknown']),
    download_url: z.string().optional(),
    preview_url: z.string().optional(),
    extension: z.string(),
})

const collectibleCollectionSchema = z.object({
    // Backend collection ids can exceed 2^53 — see uint64IdSchema.
    id: uint64IdSchema.optional(),
    name: z.string(),
    description: z.string().optional(),
})

const collectibleResponseSchema = z.object({
    title: z.string().optional(),
    standard: z
        .enum([
            AlgorandCollectibleStandard.arc3,
            AlgorandCollectibleStandard.arc69,
        ])
        .optional(),
    primary_image: z.string().nullable().optional(),
    media_type: z.enum([
        'image',
        'video',
        'audio',
        'model',
        'mixed',
        'unknown',
    ]),
    explorer_url: z.string(),
    collection: collectibleCollectionSchema.nullable().optional(),
    description: z.string().optional(),
    traits: z.array(collectibleTraitSchema).optional().default([]),
    media: z.array(collectibleMediaSchema).optional().default([]),
})

export type CollectibleResponse = z.infer<typeof collectibleResponseSchema>

export const assetResponseSchema = z.object({
    asset_id: uint64IdSchema,
    name: z.string().optional(),
    logo: z.string().nullable().optional(),
    unit_name: z.string().optional(),
    fraction_decimals: z.number(),
    total: z.string(),
    usd_value: z.string().nullable().optional(),
    is_verified: z.boolean().optional().nullable(),
    is_deleted: z.boolean().optional().nullable(),
    verification_tier: z.string(),
    explorer_url: z.string().nullable().optional(),
    collectible: collectibleResponseSchema.nullable().optional(),
    creator: z.object({
        address: z.string(),
    }),
    type: z.string().nullable().optional(),
    category: z.number().nullable(),
    labels: z.array(z.any()).nullable().optional(),
    is_favorited: z.boolean().optional(),
    is_price_alert_enabled: z.boolean().optional(),
    description: z.string().nullable().optional(),
    url: z.string().nullable().optional(),
    project_url: z.string().nullable().optional(),
    project_name: z.string().nullable().optional(),
    discord_url: z.string().nullable().optional(),
    telegram_url: z.string().nullable().optional(),
    twitter_username: z.string().nullable().optional(),
})

export const assetsResponseSchema = z.object({
    results: z.array(assetResponseSchema),
    next: z.string().nullable().optional(),
    previous: z.string().nullable().optional(),
})

// What a live answer is read with; the strict one above checks test fixtures.
export const assetsEnvelopeSchema = assetsResponseSchema.extend({
    results: z.array(z.unknown()),
})

export const publicAssetResponseSchema = z.object({
    asset_id: uint64IdSchema,
    name: z.string().optional().nullable(),
    unit_name: z.string().optional().nullable(),
    fraction_decimals: z.number(),
    // uint64 total: max-supply ASAs (~2^64) exceed double precision, so the
    // precision-safe JSON parser delivers them as strings — accept both.
    total_supply: z.union([z.number(), z.string()]),
    total_supply_as_str: z.string(),
    is_deleted: z.boolean().optional().nullable(),
    creator_address: z.string().optional().nullable(),
    url: z.string().optional().nullable(),
    logo: z.string().optional().nullable(),
    verification_tier: z.string(),
    usd_value: z.string().nullable().optional(),
    usd_value_24_hour_ago: z.string().nullable().optional(),
    is_collectible: z.boolean(),
})

export const indexerAssetResponseSchema = z.object({
    asset: z.object({
        'created-at-round': z.number().optional(),
        deleted: z.boolean().optional(),
        'destroyed-at-round': z.number().optional(),
        index: uint64IdSchema,
        params: z.object({
            clawback: z.string().optional(),
            creator: z.string(),
            decimals: z.number(),
            'default-frozen': z.boolean().optional(),
            freeze: z.string().optional(),
            manager: z.string().optional(),
            'metadata-hash': z.string().optional(),
            name: z.string().optional(),
            'name-b64': z.string().optional(),
            reserve: z.string().optional(),
            // uint64 total — see total_supply above for why string is accepted
            total: z.union([z.number(), z.string()]),
            'unit-name': z.string().optional(),
            'unit-name-b64': z.string().optional(),
            url: z.string().optional(),
            'url-b64': z.string().optional(),
        }),
    }),
    'current-round': z.number(),
})

// The multichain v4 item, read here only for its group: Django's asset
// endpoints don't carry it.
export const crossChainAssetGroupsResponseSchema = z.object({
    results: z.array(
        z.object({
            asset_id: z.string(),
            cross_chain_asset_group: z
                .object({
                    id: z.string(),
                    name: z.string(),
                    symbol: z.string(),
                })
                .nullable(),
        }),
    ),
})

// The multichain v4 item, read in full. `creator.id` is a decimal string here,
// but sync needs only the address, so the default strip drops it.
export const assetItemResponseSchema = z.object({
    /** CAIP-19: `algorand:{genesis}/asa:{id}`. */
    asset_id: z.string(),
    type: z.string().nullable(),
    name: z.string().nullable(),
    unit_name: z.string().nullable(),
    fraction_decimals: z.number().int().min(0).nullable(),
    logo: z.string().nullable(),
    is_verified: z.boolean(),
    verification_tier: z.string(),
    explorer_url: z.string().nullable(),
    /** Base units. Null for an ASA the backend has no row for. */
    total: z.string().regex(/^\d+$/).nullable(),
    is_deleted: z.boolean(),
    creator: z.object({ address: z.string() }).nullable(),
    collectible: collectibleResponseSchema.nullable(),
    category: z.number().nullable(),
    labels: z.array(z.any()).nullable(),
    is_favorited: z.boolean(),
    is_price_alert_enabled: z.boolean(),
    cross_chain_asset_group: z
        .object({
            id: z.string(),
            name: z.string(),
            symbol: z.string(),
        })
        .nullable()
        .optional(),
})

// Rows are checked one by one, so one row of a shape this client predates
// drops only that asset rather than the whole batch.
export const assetItemsResponseSchema = z.object({
    results: z.array(z.object({ asset_id: z.string() }).passthrough()),
})

export type AssetItemResponse = z.infer<typeof assetItemResponseSchema>
export type PublicAssetResponse = z.infer<typeof publicAssetResponseSchema>
export type AssetResponse = z.infer<typeof assetResponseSchema>
export type AssetsResponse = z.infer<typeof assetsResponseSchema>
export type IndexerAssetResponse = z.infer<typeof indexerAssetResponseSchema>
