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

import { defineConfig } from 'vite'
import { resolve } from 'path'
import react from '@vitejs/plugin-react'
import { defineLibraryConfig } from '@perawallet/wallet-core-devtools/vite/library'

export default defineConfig(
    defineLibraryConfig({
        root: __dirname,
        entry: {
            index: resolve(__dirname, 'src/index.ts'),
            'test-utils/index': resolve(__dirname, 'src/test-utils/index.ts'),
            queue: resolve(__dirname, 'src/queue/index.ts'),
        },
        // Only test-utils imports vitest, and only a test run loads test-utils.
        external: ['vitest'],
        plugins: [react()],
    }),
)
