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

import { readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/** What `keystore` itself gets when it imports `specifier`. */
const resolveFrom = (keystore: string, specifier: string): string => {
    const manifest = fileURLToPath(
        new URL(
            `../../../node_modules/@algorandfoundation/${keystore}/package.json`,
            import.meta.url,
        ),
    )
    return createRequire(realpathSync(manifest)).resolve(specifier)
}

// The keystore packages import Falcon under its old names, so without the
// pnpm overrides they load the original builds, which our patches do not cover.
describe('the Falcon packages the keystore loads', () => {
    it.each(['keystore-core', 'keystore-web'])(
        '%s gets the patched WASM build',
        keystore => {
            const entry = resolveFrom(keystore, 'falcon-1024')

            expect(entry).toContain('@algorandfoundation/falcon-wasm')
            expect(readFileSync(entry, 'utf8')).toContain(
                'HEAPU8.set(initialMemory)',
            )
        },
    )

    it('react-native-keystore gets the patched native build', () => {
        const manifest = resolveFrom(
            'react-native-keystore',
            '@joe-p/react-native-falcon/package.json',
        )

        expect(manifest).toContain('@algorandfoundation/react-native-falcon')
        expect(
            readFileSync(
                new URL('falcon/deterministic.c', `file://${manifest}`),
                'utf8',
            ),
        ).toContain('wipe(tmpkg')
    })
})
