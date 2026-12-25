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

import { execFile, execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const require = createRequire(import.meta.url)

export type FalconCase = { seed: Uint8Array; message: Uint8Array }

export type FalconOutput = {
    publicKey: string
    privateKey: string
    signature: string
}

const toHex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')

/** Both entry points falcon-1024 ships: node `require` gets one, bundlers the other. */
export const falconWasmEntries = (): { cjs: string; esm: string } => {
    const cjs = require.resolve('falcon-1024')
    const root = path.resolve(path.dirname(cjs), '..')
    const manifest = JSON.parse(
        readFileSync(path.join(root, 'package.json'), 'utf8'),
    ) as { exports: { '.': { import: { default: string } } } }
    return { cjs, esm: path.join(root, manifest.exports['.'].import.default) }
}

// Run in a plain node child rather than here: vitest's vmThreads pool gives
// each spec its own `WebAssembly` global, so patching it in-process would miss
// the module if anything in this realm had already loaded it.
const CAPTURE_SCRIPT = `
const captured = []
const keep = (src) => captured.push(Buffer.from(ArrayBuffer.isView(src)
    ? src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength)
    : src).toString('base64'))
const { Module, instantiate } = WebAssembly
WebAssembly.Module = new Proxy(Module, {
    construct(target, args) { keep(args[0]); return Reflect.construct(target, args) },
})
WebAssembly.instantiate = (src, imports) => {
    if (!(src instanceof Module)) keep(src)
    return instantiate(src, imports)
}
await import(new URL('file://' + process.argv.at(-1)))
process.stdout.write(JSON.stringify(captured))
`

/**
 * The WebAssembly bytes an entry point actually instantiates. falcon-1024
 * embeds them in the JS rather than shipping a `.wasm`, so capturing them at
 * instantiation avoids depending on how the bundler encoded them.
 */
export const captureEmbeddedWasm = (entry: string): Uint8Array[] => {
    const out = execFileSync(
        process.execPath,
        ['--input-type=module', '-e', CAPTURE_SCRIPT, entry],
        { encoding: 'utf8' },
    )
    return (JSON.parse(out) as string[]).map(
        b64 => new Uint8Array(Buffer.from(b64, 'base64')),
    )
}

// f32/f64 loads, stores, constants, comparisons and arithmetic, plus every
// conversion that takes or yields a float. i32.wrap_i64 (0xa7) and
// i64.extend_i32 (0xac/0xad) sit in the same opcode range but are integer-only.
const isFloatOpcode = (op: number): boolean =>
    op === 0x2a ||
    op === 0x2b ||
    op === 0x38 ||
    op === 0x39 ||
    op === 0x43 ||
    op === 0x44 ||
    (op >= 0x5b && op <= 0x66) ||
    (op >= 0x8b && op <= 0xa6) ||
    (op >= 0xa8 && op <= 0xab) ||
    (op >= 0xae && op <= 0xbf)

/**
 * Walks every instruction of every function body and counts float opcodes by
 * hex value. Unknown instructions throw instead of being skipped, so a build
 * that starts using SIMD or another proposal fails loudly rather than passing
 * a scan that never looked at its code.
 */
export const countFloatInstructions = (
    wasm: Uint8Array,
): { functions: number; floatOps: Record<string, number> } => {
    let p = 8
    const u32 = (): number => {
        let result = 0
        let shift = 0
        let byte: number
        do {
            byte = wasm[p++]
            result += (byte & 0x7f) * 2 ** shift
            shift += 7
        } while (byte & 0x80)
        return result
    }
    const skipLeb = (): void => {
        while (wasm[p++] & 0x80);
    }

    let codeStart = -1
    while (p < wasm.length) {
        const id = wasm[p++]
        const size = u32()
        if (id === 10) codeStart = p
        p += size
    }
    if (codeStart < 0) throw new Error('no code section')

    const floatOps: Record<string, number> = {}
    p = codeStart
    const functions = u32()
    for (let fn = 0; fn < functions; fn++) {
        const end = u32() + p
        const localGroups = u32()
        for (let i = 0; i < localGroups; i++) {
            u32()
            p++
        }
        while (p < end) {
            const op = wasm[p++]
            if (isFloatOpcode(op)) {
                const key = `0x${op.toString(16)}`
                floatOps[key] = (floatOps[key] ?? 0) + 1
            }
            if (op >= 0x02 && op <= 0x04) {
                const blockType = wasm[p]
                if (
                    blockType === 0x40 ||
                    (blockType >= 0x6f && blockType <= 0x7f)
                )
                    p++
                else skipLeb()
            } else if (
                op === 0x0c ||
                op === 0x0d ||
                op === 0x10 ||
                op === 0x12 ||
                (op >= 0x20 && op <= 0x26) ||
                op === 0xd2
            ) {
                u32()
            } else if (op === 0x0e) {
                const targets = u32()
                for (let i = 0; i <= targets; i++) u32()
            } else if (op === 0x11 || op === 0x13) {
                u32()
                u32()
            } else if (op === 0x1c) {
                p += u32()
            } else if (op >= 0x28 && op <= 0x3e) {
                u32()
                u32()
            } else if (op === 0x3f || op === 0x40 || op === 0xd0) {
                p++
            } else if (op === 0x41 || op === 0x42) {
                skipLeb()
            } else if (op === 0x43) {
                p += 4
            } else if (op === 0x44) {
                p += 8
            } else if (op === 0xfc) {
                const sub = u32()
                if (sub <= 7) {
                    const key = `0xfc.${sub}`
                    floatOps[key] = (floatOps[key] ?? 0) + 1
                } else if (sub === 8) {
                    u32()
                    p++
                } else if (
                    sub === 9 ||
                    sub === 13 ||
                    (sub >= 15 && sub <= 17)
                ) {
                    u32()
                } else if (sub === 10) {
                    p += 2
                } else if (sub === 11) {
                    p++
                } else if (sub === 12 || sub === 14) {
                    u32()
                    u32()
                } else {
                    throw new Error(
                        `unknown 0xfc instruction ${sub} in function ${fn}`,
                    )
                }
            } else if (!(
                op === 0x00 ||
                op === 0x01 ||
                op === 0x05 ||
                op === 0x0b ||
                op === 0x0f ||
                op === 0x1a ||
                op === 0x1b ||
                op === 0xd1 ||
                (op >= 0x45 && op <= 0xc4)
            )) {
                throw new Error(
                    `unknown opcode 0x${op.toString(16)} in function ${fn}`,
                )
            }
        }
        if (p !== end || wasm[end - 1] !== 0x0b) {
            throw new Error(`lost instruction sync in function ${fn}`)
        }
    }
    return { functions, floatOps }
}

/**
 * Compiles @joe-p/react-native-falcon's own C sources with the host compiler
 * (`CC`, default `cc`): the same files its podspec and CMakeLists build, with
 * the same `falcon/config.h`, so only the toolchain differs from a device.
 */
export const buildNativeFalcon = async (
    optimisation: string,
    harnessFile = 'nativeFalconHarness.c',
) => {
    const root = path.dirname(
        require.resolve('@joe-p/react-native-falcon/package.json'),
    )
    const falconDir = path.join(root, 'falcon')
    const sources = readdirSync(falconDir)
        .filter(name => name.endsWith('.c'))
        .map(name => path.join(falconDir, name))
    const harness = fileURLToPath(new URL(`./${harnessFile}`, import.meta.url))
    const workDir = mkdtempSync(path.join(os.tmpdir(), 'pera-falcon-'))
    const binary = path.join(workDir, 'falcon-native')
    const compiler = process.env.CC ?? 'cc'

    try {
        await promisify(execFile)(compiler, [
            optimisation,
            '-pthread',
            `-I${falconDir}`,
            '-o',
            binary,
            harness,
            ...sources,
        ])
    } catch (error) {
        rmSync(workDir, { recursive: true, force: true })
        throw new Error(
            `Compiling the native Falcon sources with "${compiler}" failed. This check needs a C compiler; set CC to point at one.`,
            { cause: error },
        )
    }

    const exec = (input: string): string =>
        execFileSync(binary, { input, encoding: 'utf8' })

    return {
        exec,
        run(cases: FalconCase[]): FalconOutput[] {
            const input = cases
                .map(c => `${toHex(c.seed)} ${toHex(c.message) || '-'}`)
                .join('\n')
            return exec(input)
                .trim()
                .split('\n')
                .map(line => {
                    const [publicKey, privateKey, signature] = line.split(' ')
                    return { publicKey, privateKey, signature }
                })
        },
        dispose(): void {
            rmSync(workDir, { recursive: true, force: true })
        },
    }
}

export const runWasmFalcon = (cases: FalconCase[]): FalconOutput[] => {
    const falcon = require('falcon-1024') as typeof import('falcon-1024')
    const keys = new Map<string, ReturnType<typeof falcon.generateKey>>()
    return cases.map(({ seed, message }) => {
        let pair = keys.get(toHex(seed))
        if (!pair) {
            pair = falcon.generateKey(new Uint8Array(seed))
            keys.set(toHex(seed), pair)
        }
        const { publicKey, privateKey } = pair
        return {
            publicKey: toHex(publicKey),
            privateKey: toHex(privateKey),
            signature: toHex(falcon.signCompressed(privateKey, message)),
        }
    })
}
