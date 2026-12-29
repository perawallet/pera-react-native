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
import { getKeystoreStore } from '@perawallet/wallet-extension-provider'

type HeldKeys = ReturnType<typeof getKeystoreStore>['state']['keys']

/** Lists keys in the mocked keystore, which the setup file starts empty. Returns the first id. */
export const holdKeys = (...ids: string[]): string => {
    const { keys } = getKeystoreStore().state
    const missing = ids.filter(id => !keys.some(key => key.id === id))
    keys.push(...(missing.map(id => ({ id })) as HeldKeys))
    return ids[0] ?? ''
}

/** Empties the mocked keystore, as a device that lost its keys. */
export const loseHeldKeys = (): void => {
    getKeystoreStore().state.keys.length = 0
}
