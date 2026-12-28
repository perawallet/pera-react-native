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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Platform } from 'react-native'
import { mapNativeAgeResult, RNAgeGateService } from '../age-gate'

const nativeAgeGateMock = vi.hoisted(() => ({
    current: null as Record<string, unknown> | null,
}))

vi.mock('expo', () => ({
    requireOptionalNativeModule: (name: string) =>
        name === 'PeraAgeGate' ? nativeAgeGateMock.current : null,
}))

describe('mapNativeAgeResult — iOS', () => {
    it('maps a shared range with lowerBound >= 18 to adult', () => {
        const result = mapNativeAgeResult(
            { status: 'sharing', lowerBound: 18, upperBound: null },
            'ios',
        )
        expect(result).toEqual({ status: 'adult', source: 'platform' })
    })

    it('maps a shared range with upperBound < 18 to minor', () => {
        const result = mapNativeAgeResult(
            { status: 'sharing', lowerBound: 13, upperBound: 17 },
            'ios',
        )
        expect(result).toEqual({ status: 'minor', source: 'platform' })
    })

    it('maps declined sharing to an unknown that was not deferred', () => {
        const result = mapNativeAgeResult({ status: 'declined' }, 'ios')
        expect(result).toStrictEqual({ status: 'unknown', source: 'platform' })
    })

    it('maps a plain unknown to an unknown that was not deferred', () => {
        const result = mapNativeAgeResult({ status: 'unknown' }, 'ios')
        expect(result).toStrictEqual({ status: 'unknown', source: 'platform' })
    })

    it('keeps a deferred unknown apart from a plain one', () => {
        const result = mapNativeAgeResult(
            { status: 'unknown', isDeferred: true },
            'ios',
        )
        expect(result).toStrictEqual({
            status: 'unknown',
            source: 'platform',
            isDeferred: true,
        })
    })

    it('maps an ambiguous range (no bounds) to unknown', () => {
        const result = mapNativeAgeResult(
            { status: 'sharing', lowerBound: null, upperBound: null },
            'ios',
        )
        expect(result).toEqual({ status: 'unknown', source: 'platform' })
    })
})

describe('mapNativeAgeResult — Android', () => {
    it('maps ageLower >= 18 to adult', () => {
        const result = mapNativeAgeResult(
            { userStatus: 'VERIFIED', ageLower: 18, ageUpper: null },
            'android',
        )
        expect(result).toEqual({ status: 'adult', source: 'platform' })
    })

    it('maps ageUpper < 18 to minor', () => {
        const result = mapNativeAgeResult(
            { userStatus: 'VERIFIED', ageLower: 16, ageUpper: 17 },
            'android',
        )
        expect(result).toEqual({ status: 'minor', source: 'platform' })
    })

    it('maps SUPERVISED_APPROVAL_DENIED to minor', () => {
        const result = mapNativeAgeResult(
            {
                userStatus: 'SUPERVISED_APPROVAL_DENIED',
                ageLower: null,
                ageUpper: null,
            },
            'android',
        )
        expect(result).toEqual({ status: 'minor', source: 'platform' })
    })

    it('maps null/unknown to unknown', () => {
        expect(
            mapNativeAgeResult(
                { userStatus: null, ageLower: null, ageUpper: null },
                'android',
            ),
        ).toEqual({ status: 'unknown', source: 'platform' })
        expect(
            mapNativeAgeResult(
                { userStatus: 'UNKNOWN', ageLower: null, ageUpper: null },
                'android',
            ),
        ).toEqual({ status: 'unknown', source: 'platform' })
    })
})

describe('RNAgeGateService', () => {
    beforeEach(() => {
        vi.restoreAllMocks()
        Platform.OS = 'ios'
        nativeAgeGateMock.current = null
    })

    it('returns unknown when the native module is absent', async () => {
        const service = new RNAgeGateService()
        await expect(service.requestAgeRange(18)).resolves.toEqual({
            status: 'unknown',
            source: 'platform',
        })
    })

    it('returns manual capability when the native module is absent', async () => {
        const service = new RNAgeGateService()
        await expect(service.getDeviceCapability()).resolves.toBe('manual')
    })

    it('normalizes a native iOS adult result', async () => {
        nativeAgeGateMock.current = {
            requestAgeRange: vi
                .fn()
                .mockResolvedValue({ status: 'sharing', lowerBound: 18 }),
            getDeviceCapability: vi.fn().mockResolvedValue('platform'),
        }
        const service = new RNAgeGateService()
        await expect(service.requestAgeRange(18)).resolves.toEqual({
            status: 'adult',
            source: 'platform',
        })
        await expect(service.getDeviceCapability()).resolves.toBe('platform')
    })

    it('passes a deferred iOS answer through to the caller', async () => {
        nativeAgeGateMock.current = {
            requestAgeRange: vi
                .fn()
                .mockResolvedValue({ status: 'unknown', isDeferred: true }),
            getDeviceCapability: vi.fn().mockResolvedValue('platform'),
        }
        const service = new RNAgeGateService()
        await expect(service.requestAgeRange(18)).resolves.toStrictEqual({
            status: 'unknown',
            source: 'platform',
            isDeferred: true,
        })
    })

    it('returns unknown when the native call throws', async () => {
        nativeAgeGateMock.current = {
            requestAgeRange: vi.fn().mockRejectedValue(new Error('boom')),
            getDeviceCapability: vi.fn().mockResolvedValue('platform'),
        }
        const service = new RNAgeGateService()
        await expect(service.requestAgeRange(18)).resolves.toEqual({
            status: 'unknown',
            source: 'platform',
        })
    })

    it('returns manual when getDeviceCapability throws', async () => {
        nativeAgeGateMock.current = {
            requestAgeRange: vi
                .fn()
                .mockResolvedValue({ status: 'sharing', lowerBound: 18 }),
            getDeviceCapability: vi.fn().mockRejectedValue(new Error('boom')),
        }
        const service = new RNAgeGateService()
        await expect(service.getDeviceCapability()).resolves.toBe('manual')
    })
})
