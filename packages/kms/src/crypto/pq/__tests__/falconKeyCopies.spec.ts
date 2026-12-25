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

import { execFileSync } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFalconBinding } from '../../../../node_modules/@algorandfoundation/react-native-keystore/dist/falcon.js'
import { getFalconModule } from '../falconModule'
import { createRNFalconProvider } from '../rnFalconProvider'
import { buildNativeFalcon, falconWasmEntries } from './falconBuilds'

vi.mock('../falconModule', () => ({ getFalconModule: vi.fn() }))

const SEED = new Uint8Array(32).fill(7)
const PRIVATE_KEY = new Uint8Array(2305).fill(9)
const MESSAGE = new Uint8Array(32).fill(3)

type Received = { contents: number; buffer: ArrayBuffer }

/** Stands in for the nitro module and keeps the buffers it was handed. */
const recordingModule = (failure?: Error) => {
    const received: Received[] = []
    const keep = (buffer?: ArrayBuffer): void => {
        if (!buffer) return
        received.push({ contents: new Uint8Array(buffer)[0], buffer })
        if (failure) throw failure
    }
    return {
        received,
        module: {
            publicKeySize: 1793,
            generateKey: (seed?: ArrayBuffer) => {
                keep(seed)
                return {
                    publicKey: new ArrayBuffer(1793),
                    privateKey: new ArrayBuffer(2305),
                }
            },
            signCompressed: (privateKey: ArrayBuffer) => {
                keep(privateKey)
                return new ArrayBuffer(10)
            },
            verify: () => {},
        },
    }
}

const expectWiped = (received: Received[], contents: number): void => {
    expect(received).toHaveLength(1)
    // The native call has to see the real bytes, not an already wiped buffer.
    expect(received[0].contents).toBe(contents)
    expect(new Uint8Array(received[0].buffer).every(b => b === 0)).toBe(true)
}

describe('native Falcon key copies', () => {
    afterEach(() => vi.mocked(getFalconModule).mockReset())

    it.each([
        ['succeeds', undefined],
        ['throws', new Error('native failure')],
    ])('kms wipes the seed copy when the native call %s', (_, failure) => {
        const { module, received } = recordingModule(failure)
        vi.mocked(getFalconModule).mockReturnValue(module)

        const derive = () =>
            createRNFalconProvider().generateKeypairFromSeed(SEED)

        if (failure) expect(derive).toThrow(failure)
        else derive()
        expectWiped(received, SEED[0])
        expect(SEED[0]).toBe(7)
    })

    it.each([
        ['succeeds', undefined],
        ['throws', new Error('native failure')],
    ])(
        'the keystore wipes the seed and private key copies when the native call %s',
        (_, failure) => {
            const keygen = recordingModule(failure)
            const signing = recordingModule(failure)

            const generate = () =>
                createFalconBinding(keygen.module).generateKey(SEED)
            const sign = () =>
                createFalconBinding(signing.module).signCompressed(
                    PRIVATE_KEY,
                    MESSAGE,
                )

            if (failure) {
                expect(generate).toThrow(failure)
                expect(sign).toThrow(failure)
            } else {
                generate()
                sign()
            }
            expectWiped(keygen.received, SEED[0])
            expectWiped(signing.received, PRIVATE_KEY[0])
        },
    )
})

// A plain node child for the reason `falconBuilds.ts` gives: patching
// `WebAssembly` in this realm would miss a module that is already loaded.
const MEMORY_SCRIPT = `
const memories = []
const keep = instance => memories.push(
    Object.values(instance.exports).find(e => e instanceof WebAssembly.Memory),
)
const { Instance, instantiate } = WebAssembly
WebAssembly.Instance = new Proxy(Instance, {
    construct(target, args) {
        const instance = Reflect.construct(target, args)
        keep(instance)
        return instance
    },
})
WebAssembly.instantiate = async (...args) => {
    const result = await instantiate(...args)
    keep(result.instance ?? result)
    return result
}
const falcon = await import(new URL('file://' + process.argv.at(-1)))
if (memories.length !== 1) throw new Error('expected one instance')

const snapshot = () => Buffer.from(memories[0].buffer).toString('latin1')
const loaded = snapshot()
const unchanged = {}
const message = new Uint8Array(32).fill(3)

const { publicKey, privateKey } = falcon.generateKey(new Uint8Array(32).fill(7))
unchanged.generateKey = snapshot() === loaded
const signature = falcon.signCompressed(privateKey, message)
unchanged.signCompressed = snapshot() === loaded
falcon.verifyCompressed(publicKey, signature, message)
unchanged.verifyCompressed = snapshot() === loaded
try {
    falcon.signCompressed(new Uint8Array(2305).fill(9), message)
    unchanged.failedSign = 'did not throw'
} catch {
    unchanged.failedSign = snapshot() === loaded
}
process.stdout.write(JSON.stringify(unchanged))
`

describe('WASM Falcon memory', () => {
    const { cjs, esm } = falconWasmEntries()

    it.each([
        ['ESM', esm],
        ['CJS', cjs],
    ])(
        'the %s build is back to its just-loaded memory after every operation',
        (_, entry) => {
            const out = execFileSync(
                process.execPath,
                ['--input-type=module', '-e', MEMORY_SCRIPT, entry],
                { encoding: 'utf8' },
            )

            expect(JSON.parse(out)).toEqual({
                generateKey: true,
                signCompressed: true,
                verifyCompressed: true,
                failedSign: true,
            })
        },
        60_000,
    )
})

describe('native Falcon stack', () => {
    it.each(['-O0', '-O2'])(
        'built at %s, leaves no secret polynomial behind',
        async optimisation => {
            const native = await buildNativeFalcon(
                optimisation,
                'nativeFalconStack.c',
            )
            try {
                expect(native.exec('')).toBe('keygen: clean\nsign: clean\n')
            } finally {
                native.dispose()
            }
        },
        60_000,
    )
})
