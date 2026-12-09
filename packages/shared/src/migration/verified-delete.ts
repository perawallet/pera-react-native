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

import type { Optional } from '../utils/types'
import { reportMigrationOutcome } from './outcome-reporter'
import { unreachableRead, type ReadResult } from './read-result'
import type { MigrationSubject } from './snapshot'

export type SecretKind =
    | 'signing-key'
    | 'seed'
    | 'passkey-credential'
    | 'master-key'
    | 'session-key'

/**
 * Both thunks return the same derivation (`docs/MIGRATIONS.md` § "What counts
 * as proof"). Each returned buffer becomes the gate's to zero, so return a
 * copy, never a view of one you keep.
 */
export type SecretProof = {
    readonly kind: SecretKind
    readonly source: () => Promise<ReadResult<Uint8Array>>
    readonly replacement: () => Promise<ReadResult<Uint8Array>>
}

export type DeleteRefusal =
    | 'source-unread'
    | 'replacement-unread'
    | 'no-replacement'
    | 'mismatch'
    | 'proof-threw'

const deleteAuthorizationBrand: unique symbol = Symbol('DeleteAuthorization')

/** Only `deleteVerified` mints one; `proved` is the number of secrets proved. */
export type DeleteAuthorization = {
    readonly proved: number
    readonly [deleteAuthorizationBrand]: true
}

export type VerifiedDeleteRequest = MigrationSubject & {
    readonly secrets: ReadResult<readonly SecretProof[]>
    readonly remove: (authorization: DeleteAuthorization) => Promise<void>
}

export type VerifiedDeleteResult =
    | { readonly outcome: 'applied'; readonly proved: number }
    | { readonly outcome: 'skipped'; readonly reason: 'nothing-to-do' }
    | { readonly outcome: 'refused'; readonly reason: DeleteRefusal }
    | { readonly outcome: 'failed'; readonly reason: 'write-failed' }

const authorizeDelete = (proved: number): DeleteAuthorization =>
    Object.freeze({ proved, [deleteAuthorizationBrand]: true as const })

// Listed in SECRET_PRODUCERS so `pera/secret-buffer-zeroed` checks that the
// gate wipes what its thunks hand back, which the rule cannot see through.
const unwrapProofBytes = (
    result: Extract<ReadResult<Uint8Array>, { status: 'read' }>,
): Uint8Array => result.value

const isBytes = (value: unknown): value is Uint8Array =>
    // Not `instanceof`: a buffer from another realm must still count.
    Object.prototype.toString.call(value) === '[object Uint8Array]'

// Constant-time, like `equalBytes` in packages/kms, which this package cannot import.
const sameDerivation = (
    source: Uint8Array,
    replacement: Uint8Array,
): boolean => {
    if (!isBytes(source) || !isBytes(replacement)) return false
    // Views over the same memory were not derived independently. Offset too:
    // pooled Node Buffers share a `.buffer` at different offsets.
    if (
        source.buffer === replacement.buffer &&
        source.byteOffset === replacement.byteOffset
    ) {
        return false
    }
    if (source.length === 0 || source.length !== replacement.length) {
        return false
    }
    let difference = 0
    for (let index = 0; index < source.length; index += 1) {
        difference |= source[index] ^ replacement[index]
    }
    return difference === 0
}

const proveSecret = async (
    proof: SecretProof,
): Promise<Optional<DeleteRefusal>> => {
    try {
        const sourceRead = await proof.source()
        if (sourceRead.status !== 'read') return 'source-unread'
        const source = unwrapProofBytes(sourceRead)
        try {
            const replacementRead = await proof.replacement()
            switch (replacementRead.status) {
                case 'absent': {
                    return 'no-replacement'
                }
                case 'failed': {
                    return 'replacement-unread'
                }
                case 'read': {
                    const replacement = unwrapProofBytes(replacementRead)
                    try {
                        return sameDerivation(source, replacement)
                            ? undefined
                            : 'mismatch'
                    } finally {
                        replacement.fill(0)
                    }
                }
                default: {
                    return unreachableRead(replacementRead)
                }
            }
        } finally {
            source.fill(0)
        }
    } catch {
        return 'proof-threw'
    }
}

const decide = async (
    request: VerifiedDeleteRequest,
): Promise<VerifiedDeleteResult> => {
    let proved = 0
    try {
        const { secrets } = request
        switch (secrets.status) {
            case 'failed': {
                return { outcome: 'refused', reason: 'source-unread' }
            }
            case 'absent': {
                return { outcome: 'skipped', reason: 'nothing-to-do' }
            }
            case 'read': {
                // One at a time: no two plaintexts are alive together, and the
                // first refusal means later secrets are never unsealed.
                for (const proof of secrets.value) {
                    const refusal = await proveSecret(proof)
                    if (refusal !== undefined) {
                        return { outcome: 'refused', reason: refusal }
                    }
                    proved += 1
                }
                break
            }
            default: {
                return unreachableRead(secrets)
            }
        }
    } catch {
        return { outcome: 'refused', reason: 'proof-threw' }
    }
    try {
        await request.remove(authorizeDelete(proved))
    } catch {
        return { outcome: 'failed', reason: 'write-failed' }
    }
    return { outcome: 'applied', proved }
}

/**
 * Calls `remove` only after every secret's replacement derives the same bytes
 * as the copy being deleted. All or nothing per call; never rejects; reports
 * one `delete` event. A refusal writes nothing, so the migration stays eligible.
 */
export const deleteVerified = async (
    request: VerifiedDeleteRequest,
): Promise<VerifiedDeleteResult> => {
    const result = await decide(request)
    try {
        reportMigrationOutcome({
            mechanism: request.mechanism,
            migrationId: request.migrationId,
            operation: 'delete',
            ...result,
        })
    } catch {
        // A malformed request must not turn a decision into a rejection.
    }
    return result
}
