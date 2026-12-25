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

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const { registeredStores } = vi.hoisted(() => ({
    registeredStores: [] as string[],
}))

vi.mock('@perawallet/wallet-core-shared', async importOriginal => ({
    ...(await importOriginal<object>()),
    registerStore: ({ name }: { name: string }) => registeredStores.push(name),
}))

const sourceOf = (file: string): string =>
    readFileSync(join(import.meta.dirname, '..', file), 'utf8')

const onDemand = [
    ...sourceOf('lazy-screens.ts').matchAll(
        /require\('([^']+)'\) as typeof import\('([^']+)'\)/g,
    ),
].map(([, required = '', typed]) => ({ required, typed }))

describe('screens loaded on demand', () => {
    it('types each required module as itself', () => {
        expect(onDemand.length).toBeGreaterThan(5)
        for (const { required, typed } of onDemand) {
            expect(typed).toBe(required)
        }
    })

    // One static import puts the whole feature back into startup.
    it.each(['index.tsx', 'tabbar.tsx', 'tab-screens.tsx', 'lazy-screens.ts'])(
        'has no static import of them in %s',
        file => {
            const imported = [
                ...sourceOf(file).matchAll(
                    / from '([^']+)'|^import '([^']+)'/gm,
                ),
            ].map(([, named, bare]) => named ?? bare)

            expect(
                onDemand.filter(({ required }) => imported.includes(required)),
            ).toEqual([])
        },
    )

    it('registers the Discover stores without opening Discover, so a full reset clears them', async () => {
        await import('../lazy-screens')

        expect(registeredStores).toEqual(
            expect.arrayContaining([
                'discover-favorites-store',
                'discover-recent-searches-store',
                'discover-favorites-filter-store',
            ]),
        )
    })
})
