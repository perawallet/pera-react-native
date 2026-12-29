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

import { describe, it, expect, vi } from 'vitest'
import { getImageBase64 } from '../getImageBase64'
import { files } from './fakeFileSystem'

vi.mock('expo-file-system', () => import('./fakeFileSystem'))

describe('getImageBase64', () => {
    it('returns the bytes of the downloaded image and keeps no copy', async () => {
        await expect(
            getImageBase64('https://example.com/nft.png', 'collectible_12345'),
        ).resolves.toBe('base64:https://example.com/nft.png')

        expect(files.size).toBe(0)
    })
})
