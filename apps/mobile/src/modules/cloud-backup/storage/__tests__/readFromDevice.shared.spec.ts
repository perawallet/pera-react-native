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

// @vitest-environment node

import { describe, expect, test } from 'vitest'
import { UnreadableCredentialsFileError } from '@perawallet/wallet-core-backup'
import { readPickedFileText } from '../readFromDevice.shared'

describe('readPickedFileText', () => {
    test('resolves the text of the file', async () => {
        const file = { text: async () => 'contents' }

        await expect(readPickedFileText(file)).resolves.toBe('contents')
    })

    test('calls text on the file so a method keeps its receiver', async () => {
        const file = {
            value: 'bound',
            text(this: { value: string }) {
                return Promise.resolve(this.value)
            },
        }

        await expect(readPickedFileText(file)).resolves.toBe('bound')
    })

    test('wraps a rejection that is not an Error, keeping its value', async () => {
        const file = { text: () => Promise.reject('NotReadableError') }

        const error = await readPickedFileText(file).catch((e: unknown) => e)

        expect(error).toBeInstanceOf(UnreadableCredentialsFileError)
        expect(
            (error as UnreadableCredentialsFileError).originalError?.message,
        ).toContain('NotReadableError')
    })
})
