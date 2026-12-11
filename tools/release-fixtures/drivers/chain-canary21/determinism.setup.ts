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

// Runs inside the release tag. Every source of randomness and time a run can
// reach is replaced, so the same request writes the same bytes in any process.

import { vi } from 'vitest'

// Hoisted with the `node:crypto` mocks below, which close over it. It cannot
// import: the mocks replace `node:crypto` for every importer, and an import
// here would run their factories before the generator they close over exists.
const seeded = vi.hoisted(() => {
    const builtin = (id: string): never =>
        (
            process as unknown as { getBuiltinModule: (name: string) => never }
        ).getBuiltinModule(id)
    const { createHmac } = builtin(
        'node:crypto',
    ) as typeof import('node:crypto')
    const { readFileSync } = builtin('node:fs') as typeof import('node:fs')

    /** HMAC-SHA256 in counter mode: the same seed draws the same bytes. */
    const createDeterministicRandom = (
        seed: string,
    ): { fill(bytes: Uint8Array): Uint8Array; nextFloat(): number } => {
        let counter = 0n
        let block = Buffer.alloc(0)
        let offset = 0
        const nextByte = (): number => {
            if (offset >= block.length) {
                const index = Buffer.alloc(8)
                index.writeBigUInt64BE(counter)
                counter += 1n
                block = createHmac('sha256', seed).update(index).digest()
                offset = 0
            }
            return block[offset++] as number
        }
        return {
            fill(bytes) {
                for (let i = 0; i < bytes.length; i++) bytes[i] = nextByte()
                return bytes
            },
            // 48 random bits, so the result is an exact double below 1.
            nextFloat() {
                let value = 0
                for (let i = 0; i < 6; i++) value = value * 256 + nextByte()
                return value / 2 ** 48
            },
        }
    }

    const request = JSON.parse(
        readFileSync(process.env.RELEASE_FIXTURE_REQUEST as string, 'utf8'),
    ) as { rngSeed: string; clockEpochMs: number }
    const random = createDeterministicRandom(request.rngSeed)

    const uuid = (): string => {
        const bytes = random.fill(new Uint8Array(16))
        bytes[6] = ((bytes[6] as number) & 0x0f) | 0x40
        bytes[8] = ((bytes[8] as number) & 0x3f) | 0x80
        const hex = Buffer.from(bytes).toString('hex')
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
    }

    const randomFillSync = <T extends ArrayBufferView>(target: T): T => {
        random.fill(
            new Uint8Array(target.buffer, target.byteOffset, target.byteLength),
        )
        return target
    }

    const randomBytes = (size: number, callback?: unknown): Buffer | void => {
        const bytes = Buffer.from(random.fill(new Uint8Array(size)))
        if (typeof callback === 'function') {
            callback(null, bytes)
            return
        }
        return bytes
    }

    const getRandomValues = <T extends ArrayBufferView | null>(array: T): T => {
        if (array !== null) randomFillSync(array)
        return array
    }

    const overrides = {
        randomBytes,
        randomFillSync,
        randomUUID: uuid,
        getRandomValues,
    }

    return {
        createDeterministicRandom,
        random,
        uuid,
        getRandomValues,
        clockEpochMs: request.clockEpochMs,
        withOverrides: async (
            importOriginal: () => Promise<Record<string, unknown>>,
        ) => {
            const actual = await importOriginal()
            return {
                ...actual,
                ...overrides,
                default: {
                    ...(actual.default as Record<string, unknown>),
                    ...overrides,
                },
            }
        },
    }
})

export const createDeterministicRandom = seeded.createDeterministicRandom

vi.mock('node:crypto', seeded.withOverrides)
vi.mock('crypto', seeded.withOverrides)

vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(
    seeded.getRandomValues as never,
)
vi.spyOn(globalThis.crypto, 'randomUUID').mockImplementation(
    seeded.uuid as never,
)
vi.spyOn(Math, 'random').mockImplementation(() => seeded.random.nextFloat())

vi.useFakeTimers({ toFake: ['Date'], now: seeded.clockEpochMs })
