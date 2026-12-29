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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { requireOptionalNativeModule } from 'expo'
import { RNWebViewDataService } from '../web-view-data'

vi.mock('expo', () => ({ requireOptionalNativeModule: vi.fn() }))

const nativeClears = (clear: () => Promise<void>) =>
    vi
        .mocked(requireOptionalNativeModule)
        .mockReturnValue({ clearWebViewData: clear })

const clearWebViewData = () => new RNWebViewDataService().clear()

describe('RNWebViewDataService', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    it('waits for the native clear', async () => {
        const clear = vi.fn().mockResolvedValue(undefined)
        nativeClears(clear)

        await clearWebViewData()

        expect(clear).toHaveBeenCalledOnce()
    })

    it('gives up on a native clear that never answers', async () => {
        nativeClears(() => new Promise(() => {}))

        const cleared = expect(clearWebViewData()).rejects.toThrow('timed out')
        await vi.advanceTimersByTimeAsync(5000)

        await cleared
    })

    it('rejects when the build has no native module', async () => {
        vi.mocked(requireOptionalNativeModule).mockReturnValue(null)

        await expect(clearWebViewData()).rejects.toThrow('missing')
    })
})
