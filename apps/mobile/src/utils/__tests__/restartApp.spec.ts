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

import { afterEach, describe, expect, it, vi } from 'vitest'
import { reloadAppAsync } from 'expo'
import { logger } from '@perawallet/wallet-core-shared'
import { restartApp } from '../restartApp'

describe('restartApp', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('logs a refused restart instead of leaving it unhandled', async () => {
        const error = new Error('refused')
        vi.mocked(reloadAppAsync).mockRejectedValueOnce(error)
        const logged = vi.spyOn(logger, 'error').mockImplementation(() => {})

        restartApp()

        await vi.waitFor(() =>
            expect(logged).toHaveBeenCalledWith('App restart failed', {
                error,
            }),
        )
    })
})
