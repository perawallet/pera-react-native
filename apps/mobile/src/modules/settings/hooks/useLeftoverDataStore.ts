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

import { create } from 'zustand'
import { registerStore, type Nullable } from '@perawallet/wallet-core-shared'
import type { LeftoverDataRetry } from '@modules/settings/utils/leftoverDataRetry'

type LeftoverDataState = {
    retry: Nullable<LeftoverDataRetry>
    setRetry: (retry: Nullable<LeftoverDataRetry>) => void
}

export const useLeftoverDataStore = create<LeftoverDataState>(set => ({
    retry: null,
    setRetry: retry => set({ retry }),
}))

registerStore({
    name: 'leftover-data-store',
    clearStorage: () => {},
    resetState: () => {
        useLeftoverDataStore.getState().retry?.dispose()
        useLeftoverDataStore.setState({ retry: null })
    },
})
