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

import { describe, expect, test } from 'vitest'
import { createAccountQueue } from '../accountQueue'

const gate = () => {
    let open: () => void = () => {}
    const opened = new Promise<void>(resolve => {
        open = resolve
    })
    return { open, opened }
}

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

describe('createAccountQueue', () => {
    test('runs the tasks on one key one at a time and in order', async () => {
        const queue = createAccountQueue()
        const first = gate()
        const ran: string[] = []

        const one = queue('a', async () => {
            await first.opened
            ran.push('one')
        })
        const two = queue('a', async () => {
            ran.push('two')
        })
        await flush()

        expect(ran).toEqual([])
        first.open()
        await Promise.all([one, two])
        expect(ran).toEqual(['one', 'two'])
    })

    test('does not hold a key back for another', async () => {
        const queue = createAccountQueue()
        const first = gate()

        const held = queue('a', () => first.opened)
        await expect(queue('b', async () => 'b')).resolves.toBe('b')

        first.open()
        await held
    })

    test('still runs the waiting task after one rejects', async () => {
        const queue = createAccountQueue()

        const failed = queue('a', () => Promise.reject(new Error('down')))
        const next = queue('a', async () => 'next')

        await expect(failed).rejects.toThrow('down')
        await expect(next).resolves.toBe('next')
    })
})
