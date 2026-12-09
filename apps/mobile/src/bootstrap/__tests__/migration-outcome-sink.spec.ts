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

import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
    setMigrationOutcomeSink: vi.fn(),
    createMigrationOutcomeSink: vi.fn(),
    sink: vi.fn(),
    crashReporting: { id: 'crash-reporting' },
    analytics: { id: 'analytics' },
}))

vi.mock('@perawallet/wallet-core-shared', () => ({
    setMigrationOutcomeSink: mocks.setMigrationOutcomeSink,
}))
vi.mock('@perawallet/wallet-extension-platform', () => ({
    createMigrationOutcomeSink: mocks.createMigrationOutcomeSink,
}))
vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        crashReporting: mocks.crashReporting,
        analytics: mocks.analytics,
    }),
}))

import { bindMigrationOutcomeSink } from '../migration-outcome-sink'

describe('bindMigrationOutcomeSink', () => {
    it("binds the sink built from the provider's crash reporting and analytics", () => {
        mocks.createMigrationOutcomeSink.mockReturnValue(mocks.sink)

        bindMigrationOutcomeSink()

        expect(mocks.createMigrationOutcomeSink).toHaveBeenCalledWith(
            mocks.crashReporting,
            mocks.analytics,
        )
        expect(mocks.setMigrationOutcomeSink).toHaveBeenCalledWith(mocks.sink)
    })
})
