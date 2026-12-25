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

import { createHash } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
    buildNativeFalcon,
    captureEmbeddedWasm,
    countFloatInstructions,
    falconWasmEntries,
    runWasmFalcon,
    type FalconCase,
    type FalconOutput,
} from './falconBuilds'

// One key signs with @joe-p/react-native-falcon on a phone and falcon-1024
// (WASM) in the extension. Deterministic Falcon leaks the key if two builds
// round differently and so sign one message two ways (Lin et al., EUROCRYPT
// 2025). The native build pins FALCON_FPEMU in falcon/config.h; the WASM build
// ships prebuilt, so its setting is read here from the instructions it carries.

const bytes = (label: string, length: number): Uint8Array =>
    new Uint8Array(
        createHash('shake256', { outputLength: length }).update(label).digest(),
    )

const SEED_LENGTHS = [32, 48, 64]
const MESSAGE_LENGTHS = [0, 1, 32, 33, 256, 4096]

const CASES: FalconCase[] = [0, 1, 2, 3, 4, 5].flatMap(i =>
    MESSAGE_LENGTHS.map(length => ({
        seed: bytes(`seed-${i}`, SEED_LENGTHS[i % SEED_LENGTHS.length]),
        message: bytes(`message-${i}-${length}`, length),
    })),
)

describe('falcon-1024 WASM floating-point setting', () => {
    const { cjs, esm } = falconWasmEntries()

    it('flags a float instruction when one is there', () => {
        // (func (param f64 f64) (result f64) local.get 0 local.get 1 f64.mul)
        const f64Mul = new Uint8Array([
            0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x07, 0x01,
            0x60, 0x02, 0x7c, 0x7c, 0x01, 0x7c, 0x03, 0x02, 0x01, 0x00, 0x0a,
            0x09, 0x01, 0x07, 0x00, 0x20, 0x00, 0x20, 0x01, 0xa2, 0x0b,
        ])
        expect(WebAssembly.validate(f64Mul)).toBe(true)

        expect(countFloatInstructions(f64Mul).floatOps).toEqual({ '0xa2': 1 })
    })

    it.each([
        ['ESM', esm],
        ['CJS', cjs],
    ])(
        'the %s build carries no float instructions, so it was built with FALCON_FPEMU',
        (_, entry) => {
            const modules = captureEmbeddedWasm(entry)
            expect(modules).toHaveLength(1)

            const { functions, floatOps } = countFloatInstructions(modules[0])

            expect(functions).toBeGreaterThan(0)
            // Native-float Falcon is mostly f64 add/mul/sqrt. Any float opcode
            // here means a falcon-1024 release changed its build: check it
            // against falcon/config.h before shipping it.
            expect(floatOps).toEqual({})
        },
    )
})

describe('native Falcon matches the WASM build', () => {
    // Debug and release device builds differ in optimisation; FALCON_FPEMU
    // should make that irrelevant, which is what building both checks.
    const OPTIMISATIONS = ['-O0', '-O2']
    let natives: Awaited<ReturnType<typeof buildNativeFalcon>>[] = []
    let fromWasm: FalconOutput[]

    beforeAll(async () => {
        natives = await Promise.all(
            OPTIMISATIONS.map(flag => buildNativeFalcon(flag)),
        )
        fromWasm = runWasmFalcon(CASES)
    }, 60_000)

    afterAll(() => natives.forEach(native => native.dispose()))

    it.each(OPTIMISATIONS.map((flag, i) => [flag, i] as const))(
        'built at %s, derives the same keys and signs the same bytes for every seed and message',
        (_, i) => {
            const fromNative = natives[i].run(CASES)

            expect(fromNative).toHaveLength(CASES.length)
            // Compared whole rather than per field: a mismatch anywhere is
            // the security finding, and the diff shows which case broke.
            expect(fromNative).toEqual(fromWasm)
        },
        60_000,
    )
})
