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
import type { PeraService } from '../pera-services'
import { CONFIG_FIELDS } from './scope-configs.generated'
import type { ConfigField } from './types'

export type ConfigFieldKey = keyof typeof CONFIG_FIELDS

type KeysOfKind<Kind extends ConfigField['kind']> = {
    [Key in ConfigFieldKey]: (typeof CONFIG_FIELDS)[Key]['kind'] extends Kind
        ? Key
        : never
}[ConfigFieldKey]

export type ListConfigFieldKey = KeysOfKind<'urls' | 'services'>

export type ConfigFields = {
    [Key in ConfigFieldKey]: Key extends KeysOfKind<'urls'>
        ? string[]
        : Key extends KeysOfKind<'services'>
          ? PeraService[]
          : string
}

export const csv = (value: string): string[] =>
    value
        .split(',')
        .map(item => item.trim())
        .filter(Boolean)

// The build bakes a list as one comma string.
const listSchema = <Schema extends z.ZodType>(schema: Schema) =>
    z.preprocess(
        value => (typeof value === 'string' ? csv(value) : value),
        schema,
    )

const schemaOf = (field: ConfigField): z.ZodType => {
    switch (field.kind) {
        case 'url': {
            return z.url()
        }
        case 'text': {
            return z.string()
        }
        // The main node, which may carry its provider's API key in its URL,
        // then public fallbacks. Empty means the build ships no endpoint.
        case 'urls': {
            return listSchema(z.array(z.url()).max(field.maxUrls))
        }
        // Empty means the backend serves nothing for the network.
        case 'services': {
            return listSchema(z.array(z.enum(field.allowed)))
        }
    }
}

const FIELDS = Object.entries(CONFIG_FIELDS) as [ConfigFieldKey, ConfigField][]

const perField = <T>(
    value: (field: ConfigField) => T,
): Record<ConfigFieldKey, T> =>
    Object.fromEntries(
        FIELDS.map(([key, field]) => [key, value(field)]),
    ) as Record<ConfigFieldKey, T>

// Typed per key so zod's inferred config keeps each field's type.
export const configFieldShape = perField(schemaOf) as {
    [Key in ConfigFieldKey]: z.ZodType<ConfigFields[Key]>
}

export const configFieldDefaults = perField(field =>
    'fallback' in field ? field.fallback : [],
) as ConfigFields

export const configFieldEnv: Record<ConfigFieldKey, string> = perField(
    field => field.env,
)
