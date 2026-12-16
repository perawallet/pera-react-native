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

import type { KeychainEntry } from '../../../../../tools/release-fixtures/drivers/contract'
import { standInHooks } from './hooks'
import { seedSnapshot } from './seed'

// The enums are plain constants the keystore reads (`ACCESS_CONTROL`,
// `ACCESSIBLE`), so the real module serves them.
export * from 'react-native-keychain/lib/module/enums.js'

type Options = { service?: string } & Record<string, unknown>

const DEFAULT_SERVICE = 'default'
const entries = new Map<string, KeychainEntry>(
    Object.entries(structuredClone(seedSnapshot().keychain)),
)
let serial = 0

/** Grows with every committed write, so a stop is only taken after a change. */
export const writeSerial = (): number => serial

export const keychainState = (): Record<string, KeychainEntry> =>
    structuredClone(Object.fromEntries(entries))

const serviceOf = (options?: Options): string =>
    options?.service ?? DEFAULT_SERVICE

export const setGenericPassword = async (
    username: string,
    password: string,
    options?: Options,
) => {
    const service = serviceOf(options)
    standInHooks.beforeWrite({ store: 'keychain', service, op: 'set' })
    const { authenticationPrompt: _prompt, ...kept } = options ?? {}
    entries.set(service, {
        username,
        password,
        options: JSON.parse(JSON.stringify(kept)) as Record<string, unknown>,
    })
    serial += 1
    return { service, storage: 'keychain' }
}

export const getGenericPassword = async (options?: Options) => {
    const service = serviceOf(options)
    standInHooks.beforeKeychainRead(service)
    const entry = entries.get(service)
    return entry === undefined
        ? false
        : {
              username: entry.username,
              password: entry.password,
              service,
              storage: 'keychain',
          }
}

export const hasGenericPassword = async (options?: Options) =>
    entries.has(serviceOf(options))

export const resetGenericPassword = async (options?: Options) => {
    const service = serviceOf(options)
    standInHooks.beforeWrite({ store: 'keychain', service, op: 'reset' })
    entries.delete(service)
    serial += 1
    return true
}

export const getAllGenericPasswordServices = async () =>
    Array.from(entries.keys())
