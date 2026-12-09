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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Optional } from '../../utils/types'
import { migrationId, setMigrationOutcomeSink } from '../outcome-reporter'
import {
    readAbsent,
    readFailed,
    readValue,
    type ReadResult,
} from '../read-result'
import {
    deleteVerified,
    type DeleteAuthorization,
    type SecretProof,
    type VerifiedDeleteRequest,
} from '../verified-delete'

const subject = {
    mechanism: 'legacy-wipe',
    migrationId: migrationId('legacy-wipe/store'),
} as const

const sink = vi.fn()

type Handed = Uint8Array[]

type ProofOptions = {
    source?: () => Promise<ReadResult<Uint8Array>>
    replacement?: () => Promise<ReadResult<Uint8Array>>
}

const bytesThunk =
    (bytes: readonly number[], handed: Handed) =>
    async (): Promise<ReadResult<Uint8Array>> => {
        const buffer = Uint8Array.from(bytes)
        handed.push(buffer)
        return readValue(buffer)
    }

const proofOf = (
    handed: Handed,
    options: ProofOptions & {
        sourceBytes?: number[]
        replacementBytes?: number[]
    } = {},
): SecretProof => ({
    kind: 'signing-key',
    source: vi.fn(
        options.source ?? bytesThunk(options.sourceBytes ?? [1, 2, 3], handed),
    ),
    replacement: vi.fn(
        options.replacement ??
            bytesThunk(options.replacementBytes ?? [1, 2, 3], handed),
    ),
})

const requestOf = (
    secrets: VerifiedDeleteRequest['secrets'],
    remove: VerifiedDeleteRequest['remove'] = vi.fn(async () => {}),
): VerifiedDeleteRequest => ({ ...subject, secrets, remove })

const event = (result: Record<string, unknown>): Record<string, unknown> => ({
    ...subject,
    operation: 'delete',
    ...result,
})

const isZeroed = (buffer: Uint8Array) => buffer.every(byte => byte === 0)

describe('deleteVerified', () => {
    beforeEach(() => {
        sink.mockClear()
        setMigrationOutcomeSink(sink)
    })

    afterEach(() => {
        setMigrationOutcomeSink(null)
    })

    describe('applied', () => {
        it('removes once, with the proof count, when every replacement matches', async () => {
            const handed: Handed = []
            const remove = vi.fn(async (_: DeleteAuthorization) => {})
            const request = requestOf(
                readValue([proofOf(handed), proofOf(handed)]),
                remove,
            )

            const result = await deleteVerified(request)

            expect(result).toEqual({ outcome: 'applied', proved: 2 })
            expect(remove).toHaveBeenCalledTimes(1)
            expect(remove.mock.calls[0][0].proved).toBe(2)
            expect(sink).toHaveBeenCalledTimes(1)
            expect(sink).toHaveBeenCalledWith(event({ outcome: 'applied' }))
        })

        it('removes with zero proofs for a store that holds no secret', async () => {
            const remove = vi.fn(async (_: DeleteAuthorization) => {})

            const result = await deleteVerified(
                requestOf(readValue([]), remove),
            )

            expect(result).toEqual({ outcome: 'applied', proved: 0 })
            expect(remove.mock.calls[0][0].proved).toBe(0)
        })
    })

    describe('refused', () => {
        const expectRefused = async (
            secrets: VerifiedDeleteRequest['secrets'],
            reason: string,
        ) => {
            const remove = vi.fn(async () => {})

            const result = await deleteVerified(requestOf(secrets, remove))

            expect(result).toEqual({ outcome: 'refused', reason })
            expect(remove).not.toHaveBeenCalled()
            expect(sink).toHaveBeenCalledTimes(1)
            expect(sink).toHaveBeenCalledWith(
                event({ outcome: 'refused', reason }),
            )
        }

        it('refuses unequal derivations', async () => {
            const handed: Handed = []

            await expectRefused(
                readValue([proofOf(handed, { replacementBytes: [9, 9, 9] })]),
                'mismatch',
            )
        })

        it('refuses a source thunk that rejects', async () => {
            const handed: Handed = []
            const proof = proofOf(handed, {
                source: () => Promise.reject(new Error('boom')),
            })

            await expectRefused(readValue([proof]), 'proof-threw')
        })

        it('refuses a replacement thunk that throws synchronously', async () => {
            const handed: Handed = []
            const proof = proofOf(handed, {
                replacement: () => {
                    throw new Error('boom')
                },
            })

            await expectRefused(readValue([proof]), 'proof-threw')
        })

        it('refuses a source that failed to read', async () => {
            const handed: Handed = []
            const proof = proofOf(handed, {
                source: async () => readFailed('locked'),
            })

            await expectRefused(readValue([proof]), 'source-unread')
        })

        it('refuses a source that reads as absent', async () => {
            const handed: Handed = []
            const proof = proofOf(handed, {
                source: async () => readAbsent(),
            })

            await expectRefused(readValue([proof]), 'source-unread')
        })

        it('refuses when the list of secrets itself failed to read', async () => {
            await expectRefused(readFailed('corrupt'), 'source-unread')
        })

        it('refuses an absent replacement', async () => {
            const handed: Handed = []
            const proof = proofOf(handed, {
                replacement: async () => readAbsent(),
            })

            await expectRefused(readValue([proof]), 'no-replacement')
        })

        it('refuses a replacement that failed to read', async () => {
            const handed: Handed = []
            const proof = proofOf(handed, {
                replacement: async () => readFailed('undecryptable'),
            })

            await expectRefused(readValue([proof]), 'replacement-unread')
        })

        it('does not count two empty derivations as a match', async () => {
            const handed: Handed = []
            const proof = proofOf(handed, {
                sourceBytes: [],
                replacementBytes: [],
            })

            await expectRefused(readValue([proof]), 'mismatch')
        })

        it('does not count one buffer from both thunks as a match', async () => {
            const shared = Uint8Array.from([1, 2, 3])
            const proof = proofOf([], {
                source: async () => readValue(shared),
                replacement: async () => readValue(shared),
            })

            await expectRefused(readValue([proof]), 'mismatch')
        })

        it('refuses derivations of different lengths', async () => {
            const handed: Handed = []
            const proof = proofOf(handed, {
                sourceBytes: [1, 2, 3],
                replacementBytes: [1, 2, 3, 4],
            })

            await expectRefused(readValue([proof]), 'mismatch')
        })

        it('refuses a thunk that returns something other than bytes', async () => {
            const proof = proofOf([], {
                replacement: async () =>
                    readValue([1, 2, 3] as unknown as Uint8Array),
            })

            await expectRefused(readValue([proof]), 'mismatch')
        })

        it('refuses a replacement that is a view over the source memory', async () => {
            const shared = Uint8Array.from([1, 2, 3])
            const proof = proofOf([], {
                source: async () => readValue(shared),
                replacement: async () => readValue(shared.subarray()),
            })

            await expectRefused(readValue([proof]), 'mismatch')
        })

        it('never reads the second proof once the first refuses', async () => {
            const handed: Handed = []
            const first = proofOf(handed, { replacementBytes: [9, 9, 9] })
            const second = proofOf(handed)

            await expectRefused(readValue([first, second]), 'mismatch')

            expect(second.source).not.toHaveBeenCalled()
            expect(second.replacement).not.toHaveBeenCalled()
        })

        it('does not read the replacement when the source is unread', async () => {
            const handed: Handed = []
            const proof = proofOf(handed, {
                source: async () => readFailed('locked'),
            })

            await expectRefused(readValue([proof]), 'source-unread')

            expect(proof.replacement).not.toHaveBeenCalled()
        })

        it('refuses a list of secrets that cannot be iterated', async () => {
            await expectRefused(
                readValue(null as unknown as readonly SecretProof[]),
                'proof-threw',
            )
        })

        it('still resolves when the request itself is malformed', async () => {
            const result = await deleteVerified(
                null as unknown as VerifiedDeleteRequest,
            )

            expect(result).toEqual({
                outcome: 'refused',
                reason: 'proof-threw',
            })
        })

        it('refuses a status it does not know', async () => {
            await expectRefused(
                { status: 'maybe' } as unknown as ReadResult<
                    readonly SecretProof[]
                >,
                'proof-threw',
            )
        })
    })

    describe('skipped', () => {
        it('does nothing when there are no secrets to delete', async () => {
            const remove = vi.fn(async () => {})

            const result = await deleteVerified(requestOf(readAbsent(), remove))

            expect(result).toEqual({
                outcome: 'skipped',
                reason: 'nothing-to-do',
            })
            expect(remove).not.toHaveBeenCalled()
            expect(sink).toHaveBeenCalledTimes(1)
            expect(sink).toHaveBeenCalledWith(
                event({ outcome: 'skipped', reason: 'nothing-to-do' }),
            )
        })
    })

    describe('failed', () => {
        it('resolves to write-failed when remove rejects', async () => {
            const handed: Handed = []
            const remove = vi.fn(async () => {
                throw new Error('disk')
            })

            const result = await deleteVerified(
                requestOf(readValue([proofOf(handed)]), remove),
            )

            expect(result).toEqual({
                outcome: 'failed',
                reason: 'write-failed',
            })
            expect(sink).toHaveBeenCalledTimes(1)
            expect(sink).toHaveBeenCalledWith(
                event({ outcome: 'failed', reason: 'write-failed' }),
            )
        })

        it('resolves to write-failed when remove throws synchronously', async () => {
            const handed: Handed = []
            const remove = vi.fn((): Promise<void> => {
                throw new Error('disk')
            })

            const result = await deleteVerified(
                requestOf(readValue([proofOf(handed)]), remove),
            )

            expect(result).toEqual({
                outcome: 'failed',
                reason: 'write-failed',
            })
        })
    })

    describe('retry', () => {
        it('applies on a later call once the replacement matches', async () => {
            const handed: Handed = []
            let replacementReady = false
            const proof = proofOf(handed, {
                replacement: async () =>
                    replacementReady
                        ? readValue(Uint8Array.from([1, 2, 3]))
                        : readAbsent(),
            })
            const remove = vi.fn(async () => {})
            const request = requestOf(readValue([proof]), remove)

            const first = await deleteVerified(request)
            replacementReady = true
            const second = await deleteVerified(request)

            expect(first).toEqual({
                outcome: 'refused',
                reason: 'no-replacement',
            })
            expect(second).toEqual({ outcome: 'applied', proved: 1 })
            expect(remove).toHaveBeenCalledTimes(1)
        })
    })

    describe('zeroing', () => {
        it('zeroes every buffer after an applied delete', async () => {
            const handed: Handed = []

            await deleteVerified(
                requestOf(readValue([proofOf(handed), proofOf(handed)])),
            )

            expect(handed).toHaveLength(4)
            expect(handed.every(isZeroed)).toBe(true)
        })

        it('zeroes every buffer after a mismatch', async () => {
            const handed: Handed = []

            await deleteVerified(
                requestOf(
                    readValue([
                        proofOf(handed, { replacementBytes: [7, 7, 7] }),
                    ]),
                ),
            )

            expect(handed).toHaveLength(2)
            expect(handed.every(isZeroed)).toBe(true)
        })

        it('zeroes the source when the replacement thunk throws', async () => {
            const handed: Handed = []
            const proof = proofOf(handed, {
                replacement: () => {
                    throw new Error('boom')
                },
            })

            await deleteVerified(requestOf(readValue([proof])))

            expect(handed).toHaveLength(1)
            expect(isZeroed(handed[0])).toBe(true)
        })

        it('zeroes every buffer when remove rejects', async () => {
            const handed: Handed = []
            const remove = vi.fn(async () => {
                throw new Error('disk')
            })

            await deleteVerified(
                requestOf(readValue([proofOf(handed)]), remove),
            )

            expect(handed.every(isZeroed)).toBe(true)
        })

        it('has zeroed every buffer before remove runs', async () => {
            const handed: Handed = []
            let zeroedInside: Optional<boolean>
            const remove = vi.fn(async () => {
                zeroedInside = handed.every(isZeroed)
            })

            await deleteVerified(
                requestOf(
                    readValue([proofOf(handed), proofOf(handed)]),
                    remove,
                ),
            )

            expect(handed).toHaveLength(4)
            expect(zeroedInside).toBe(true)
        })

        it('has zeroed the first proof before the second proof reads', async () => {
            const handed: Handed = []
            let zeroedInside: Optional<boolean>
            const first = proofOf(handed)
            const second = proofOf(handed, {
                source: async () => {
                    zeroedInside = handed.every(isZeroed)
                    return readValue(Uint8Array.from([1, 2, 3]))
                },
            })

            await deleteVerified(requestOf(readValue([first, second])))

            expect(zeroedInside).toBe(true)
            expect(handed.every(isZeroed)).toBe(true)
        })
    })
})
