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

// getDeviceCapability is part of the AgeGateService contract but the
// orchestration deliberately never calls it — a manual-capability device
// surfaces as requestAgeRange → 'unknown' → needs-declaration.
const ageGate = {
    requestAgeRange: vi.fn(),
    getDeviceCapability: vi.fn(),
}
const remoteConfig = { getBooleanValue: vi.fn() }
const storage = {
    getItem: vi.fn().mockReturnValue(null),
    setItem: vi.fn(),
    removeItem: vi.fn(),
}

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({ ageGate, remoteConfig, keyValueStorage: storage }),
}))

import {
    resolveAgeGate,
    applyDeclaration,
    SHARED_AGE_REQUEST_MAX_AGE_MS,
} from '../resolveAgeGate'
import { useAgeGateStore } from '../store'

describe('resolveAgeGate', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        useAgeGateStore.getState().resetState()
        remoteConfig.getBooleanValue.mockReturnValue(false)
    })

    it('returns a cached adult decision without re-querying', async () => {
        useAgeGateStore.getState().setDecision('adult', 'platform')
        const result = await resolveAgeGate()
        expect(result).toEqual({ kind: 'resolved', status: 'adult' })
        expect(ageGate.requestAgeRange).not.toHaveBeenCalled()
    })

    it('returns a cached minor decision without re-querying', async () => {
        useAgeGateStore.getState().setDecision('minor', 'self-declared')
        const result = await resolveAgeGate()
        expect(result).toEqual({ kind: 'resolved', status: 'minor' })
        expect(ageGate.requestAgeRange).not.toHaveBeenCalled()
    })

    it('caches and returns a platform adult result', async () => {
        ageGate.requestAgeRange.mockResolvedValue({
            status: 'adult',
            source: 'platform',
        })
        const result = await resolveAgeGate()
        expect(result).toEqual({ kind: 'resolved', status: 'adult' })
        expect(useAgeGateStore.getState().status).toBe('adult')
    })

    it('caches and returns a platform minor result', async () => {
        ageGate.requestAgeRange.mockResolvedValue({
            status: 'minor',
            source: 'platform',
        })
        const result = await resolveAgeGate()
        expect(result).toEqual({ kind: 'resolved', status: 'minor' })
        expect(useAgeGateStore.getState().status).toBe('minor')
    })

    it('signals needs-declaration when platform is unknown and force_platform_age_gate is false', async () => {
        ageGate.requestAgeRange.mockResolvedValue({
            status: 'unknown',
            source: 'platform',
        })
        const result = await resolveAgeGate()
        expect(result).toEqual({ kind: 'needs-declaration' })
        expect(useAgeGateStore.getState().status).toBeNull()
    })

    it('treats platform unknown as minor when force_platform_age_gate is true', async () => {
        ageGate.requestAgeRange.mockResolvedValue({
            status: 'unknown',
            source: 'platform',
        })
        remoteConfig.getBooleanValue.mockReturnValue(true)
        const result = await resolveAgeGate()
        expect(result).toEqual({ kind: 'resolved', status: 'minor' })
        expect(useAgeGateStore.getState().status).toBe('minor')
    })

    it.each([false, true])(
        'records nothing on a deferred answer when force_platform_age_gate is %s',
        async forcePlatform => {
            ageGate.requestAgeRange.mockResolvedValue({
                status: 'unknown',
                source: 'platform',
                isDeferred: true,
            })
            remoteConfig.getBooleanValue.mockReturnValue(forcePlatform)

            const result = await resolveAgeGate()

            expect(result).toEqual({ kind: 'deferred' })
            expect(useAgeGateStore.getState().status).toBeNull()
        },
    )

    it('asks the platform again after a deferred answer and records what it says', async () => {
        ageGate.requestAgeRange
            .mockResolvedValueOnce({
                status: 'unknown',
                source: 'platform',
                isDeferred: true,
            })
            .mockResolvedValueOnce({ status: 'adult', source: 'platform' })

        await resolveAgeGate()
        const result = await resolveAgeGate()

        expect(ageGate.requestAgeRange).toHaveBeenCalledTimes(2)
        expect(result).toEqual({ kind: 'resolved', status: 'adult' })
        expect(useAgeGateStore.getState().status).toBe('adult')
    })

    it('keeps an earlier minor decision when a forced re-check is deferred', async () => {
        useAgeGateStore.getState().setDecision('minor', 'platform')
        ageGate.requestAgeRange.mockResolvedValue({
            status: 'unknown',
            source: 'platform',
            isDeferred: true,
        })

        const result = await resolveAgeGate({ force: true })

        expect(result).toEqual({ kind: 'deferred' })
        expect(useAgeGateStore.getState().status).toBe('minor')
    })

    it('force re-runs even when a minor decision is cached', async () => {
        useAgeGateStore.getState().setDecision('minor', 'self-declared')
        ageGate.requestAgeRange.mockResolvedValue({
            status: 'adult',
            source: 'platform',
        })
        const result = await resolveAgeGate({ force: true })
        expect(result).toEqual({ kind: 'resolved', status: 'adult' })
        expect(useAgeGateStore.getState().status).toBe('adult')
    })
})

// The open request is module state, so every test settles what it leaves open.
describe('resolveAgeGate requests', () => {
    const answerLater = () => {
        let settle: (answer: object) => void = () => undefined
        ageGate.requestAgeRange.mockReturnValueOnce(
            new Promise(resolve => {
                settle = resolve
            }),
        )
        return (status: 'adult' | 'minor' | 'unknown', isDeferred = false) =>
            settle({
                status,
                source: 'platform',
                ...(isDeferred && { isDeferred }),
            })
    }

    const startPastSharing = () => {
        vi.advanceTimersByTime(SHARED_AGE_REQUEST_MAX_AGE_MS)
        return resolveAgeGate()
    }

    beforeEach(() => {
        vi.useFakeTimers()
        vi.clearAllMocks()
        useAgeGateStore.getState().resetState()
        remoteConfig.getBooleanValue.mockReturnValue(false)
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('sends one platform request for checks started together and gives both its answer', async () => {
        const answer = answerLater()

        const first = resolveAgeGate()
        const second = resolveAgeGate({ force: true })
        answer('adult')

        const expected = { kind: 'resolved', status: 'adult' }
        await expect(first).resolves.toEqual(expected)
        await expect(second).resolves.toEqual(expected)
        expect(ageGate.requestAgeRange).toHaveBeenCalledTimes(1)
    })

    it('shares an unanswered request only up to the limit', async () => {
        const answerOld = answerLater()
        const answerNew = answerLater()
        const first = resolveAgeGate()

        vi.advanceTimersByTime(SHARED_AGE_REQUEST_MAX_AGE_MS - 1)
        const shared = resolveAgeGate()
        expect(ageGate.requestAgeRange).toHaveBeenCalledTimes(1)

        vi.advanceTimersByTime(1)
        const own = resolveAgeGate()
        expect(ageGate.requestAgeRange).toHaveBeenCalledTimes(2)

        answerOld('adult')
        answerNew('adult')
        await Promise.all([first, shared, own])
    })

    it.each([
        ['a minor', 'minor', false, false],
        ['an unknown with force_platform_age_gate on', 'unknown', false, true],
        ['a plain unknown', 'unknown', false, false],
        ['a deferred unknown', 'unknown', true, false],
    ] as const)(
        'drops %s that arrives after a newer request was stored',
        async (_name, status, isDeferred, forcePlatform) => {
            remoteConfig.getBooleanValue.mockReturnValue(forcePlatform)
            const answerOld = answerLater()
            const answerNew = answerLater()
            const old = resolveAgeGate()
            const newer = startPastSharing()

            answerNew('adult')
            await newer
            answerOld(status, isDeferred)

            await expect(old).resolves.toEqual({
                kind: 'resolved',
                status: 'adult',
            })
            expect(useAgeGateStore.getState().status).toBe('adult')
        },
    )

    it('drops a late answer to a request started before a declaration', async () => {
        const answer = answerLater()
        const old = resolveAgeGate()

        applyDeclaration(true)
        answer('minor')

        await expect(old).resolves.toEqual({
            kind: 'resolved',
            status: 'adult',
        })
        expect(useAgeGateStore.getState().source).toBe('self-declared')
    })

    it('reports unknown for a late answer once the newer decision is cleared', async () => {
        const answer = answerLater()
        const old = resolveAgeGate()

        applyDeclaration(true)
        useAgeGateStore.getState().resetState()
        answer('adult')

        await expect(old).resolves.toEqual({
            kind: 'resolved',
            status: 'unknown',
        })
        expect(useAgeGateStore.getState().status).toBeNull()
    })

    it('stores an old request that answers before the newer one', async () => {
        const answerOld = answerLater()
        const answerNew = answerLater()
        const old = resolveAgeGate()
        const newer = startPastSharing()

        answerOld('minor')
        await old
        expect(useAgeGateStore.getState().status).toBe('minor')

        answerNew('adult')
        await newer
        expect(useAgeGateStore.getState().status).toBe('adult')
    })
})

describe('applyDeclaration', () => {
    beforeEach(() => useAgeGateStore.getState().resetState())

    it('caches adult on a yes', () => {
        expect(applyDeclaration(true)).toBe('adult')
        expect(useAgeGateStore.getState().status).toBe('adult')
        expect(useAgeGateStore.getState().source).toBe('self-declared')
    })

    it('caches minor on a no', () => {
        expect(applyDeclaration(false)).toBe('minor')
        expect(useAgeGateStore.getState().status).toBe('minor')
        expect(useAgeGateStore.getState().source).toBe('self-declared')
    })
})
