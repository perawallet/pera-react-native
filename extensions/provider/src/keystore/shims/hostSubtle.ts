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

import { MaterialAccessError } from '@algorandfoundation/keystore-core'

export const algorithmNameOf = (algorithm: AlgorithmIdentifier): string =>
    typeof algorithm === 'string' ? algorithm : algorithm.name

// A view over the caller's buffer, not a copy: zeroing it wipes what the engine
// injected, as keystore-core's own shims do.
export const bytesOf = (source: BufferSource): Uint8Array =>
    ArrayBuffer.isView(source)
        ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
        : new Uint8Array(source)

/** A secret passed as an operation parameter, as a view over the caller's buffer. */
export const paramBytes = (
    algorithm: AlgorithmIdentifier,
    field: 'entropy' | 'privateKey',
): Uint8Array => {
    const source = (
        algorithm as Partial<Record<'entropy' | 'privateKey', BufferSource>>
    )[field]
    if (source === undefined) {
        throw new MaterialAccessError(
            `algorithm parameter "${field}" is required and must be supplied per-operation`,
        )
    }
    return bytesOf(source)
}

// keystore-core composes shims through a Proxy that binds the host's methods;
// its helper isn't exported, so this mirrors it.
export const extendHost = (
    host: SubtleCrypto,
    overrides: Partial<SubtleCrypto>,
): SubtleCrypto =>
    new Proxy(host, {
        get(target, property) {
            if (Object.prototype.hasOwnProperty.call(overrides, property)) {
                return (overrides as Record<string | symbol, unknown>)[property]
            }
            const value = Reflect.get(target, property, target)
            return typeof value === 'function' ? value.bind(target) : value
        },
    })
