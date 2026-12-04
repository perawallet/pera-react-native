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
import { registerStore } from '@perawallet/wallet-core-shared'

type OnboardingStore = {
    // In memory on purpose: a relaunch mid-flow re-derives the route from the
    // stored account and PIN instead.
    isOnboarding: boolean
    start: () => void
    finish: () => void
    resetState: () => void
}

export const useOnboardingStore = create<OnboardingStore>()(set => ({
    isOnboarding: false,
    start: () => set({ isOnboarding: true }),
    finish: () => set({ isOnboarding: false }),
    resetState: () => set({ isOnboarding: false }),
}))

registerStore({
    name: 'onboarding-store',
    clearStorage: () => {},
    resetState: () => useOnboardingStore.getState().resetState(),
})
