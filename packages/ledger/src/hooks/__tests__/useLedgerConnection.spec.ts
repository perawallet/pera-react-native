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

// @vitest-environment jsdom
import { describe, test, expect, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { LedgerScanTimeoutError } from '@perawallet/wallet-extension-ledger-shared'
import { useLedgerConnection } from '../useLedgerConnection'
import type {
    HardwareWalletTransportProvider,
    HardwareWalletDevice,
} from '@perawallet/wallet-core-hardware-wallet'

const makeProvider = () => {
    const stop = vi.fn()
    const scan = vi.fn(() => stop)
    const connect = vi.fn()
    const provider: HardwareWalletTransportProvider = {
        manufacturer: 'ledger' as const,
        transportType: 'ble' as const,
        scan,
        connect,
    } as unknown as HardwareWalletTransportProvider
    return { provider, scan, stop, connect }
}

describe('useLedgerConnection', () => {
    test('startScan transitions to scanning and accumulates unique devices', () => {
        const { provider, scan } = makeProvider()
        const { result } = renderHook(() => useLedgerConnection([provider]))

        act(() => result.current.startScan())

        expect(result.current.isScanning).toBe(true)

        const [onDevice] = scan.mock.calls[0] as [
            (d: HardwareWalletDevice) => void,
            (err: Error) => void,
        ]

        act(() => {
            onDevice({
                id: 'd1',
                name: 'Nano X',
                transportType: 'ble',
            } as HardwareWalletDevice)
            onDevice({
                id: 'd1',
                name: 'Nano X',
                transportType: 'ble',
            } as HardwareWalletDevice)
            onDevice({
                id: 'd2',
                name: 'Flex',
                transportType: 'ble',
            } as HardwareWalletDevice)
        })

        expect(result.current.devices.map(d => d.id)).toEqual(['d1', 'd2'])
    })

    test('scan error path sets error and stops scanning', () => {
        const { provider, scan } = makeProvider()
        const { result } = renderHook(() => useLedgerConnection([provider]))

        act(() => result.current.startScan())
        const [, onError] = scan.mock.calls[0] as [
            (d: HardwareWalletDevice) => void,
            (err: Error) => void,
        ]

        act(() => onError(new Error('ble unavailable')))

        expect(result.current.error?.message).toMatch(/ble unavailable/)
        expect(result.current.isScanning).toBe(false)
    })

    test('scan timeout with no device found stops the scan and surfaces a timeout error', () => {
        // The silent variant of this state left the screen faking "searching"
        // forever — the timeout must surface as a readable, retryable error.
        vi.useFakeTimers()
        try {
            const { provider, stop } = makeProvider()
            const { result } = renderHook(() => useLedgerConnection([provider]))

            act(() => result.current.startScan())
            act(() => {
                vi.advanceTimersByTime(30_000)
            })

            expect(stop).toHaveBeenCalled()
            expect(result.current.isScanning).toBe(false)
            expect(result.current.error).toBeInstanceOf(LedgerScanTimeoutError)
        } finally {
            vi.useRealTimers()
        }
    })

    test('scan timeout after a device was found stops the scan without an error', () => {
        // A populated device list is a successful scan — timing out the
        // subscription must not swap the list for an error state.
        vi.useFakeTimers()
        try {
            const { provider, scan, stop } = makeProvider()
            const { result } = renderHook(() => useLedgerConnection([provider]))

            act(() => result.current.startScan())
            const [onDevice] = scan.mock.calls[0] as [
                (d: HardwareWalletDevice) => void,
                (err: Error) => void,
            ]
            act(() => {
                onDevice({
                    id: 'd1',
                    name: 'Nano X',
                    transportType: 'ble',
                } as HardwareWalletDevice)
            })
            act(() => {
                vi.advanceTimersByTime(30_000)
            })

            expect(stop).toHaveBeenCalled()
            expect(result.current.error).toBeNull()
            expect(result.current.devices.map(d => d.id)).toEqual(['d1'])
        } finally {
            vi.useRealTimers()
        }
    })

    test('startScan while a scan is active tears down the previous scan first', () => {
        // Re-entrancy: without stop-before-start, the first scan's
        // subscriptions leak and its still-armed timeout kills the new scan
        // early.
        vi.useFakeTimers()
        try {
            const stops = [vi.fn(), vi.fn()]
            let call = 0
            const scan = vi.fn(() => stops[call++])
            const provider = {
                manufacturer: 'ledger' as const,
                transportType: 'ble' as const,
                scan,
                connect: vi.fn(),
            } as unknown as HardwareWalletTransportProvider
            const { result } = renderHook(() => useLedgerConnection([provider]))

            act(() => result.current.startScan())
            act(() => {
                vi.advanceTimersByTime(15_000)
            })
            act(() => result.current.startScan())

            // The first scan's subscription was released...
            expect(stops[0]).toHaveBeenCalled()
            expect(stops[1]).not.toHaveBeenCalled()
            expect(result.current.isScanning).toBe(true)

            // ...and its timer no longer points at the new scan: only the
            // full fresh budget stops scan #2.
            act(() => {
                vi.advanceTimersByTime(16_000)
            })
            expect(result.current.isScanning).toBe(true)
            act(() => {
                vi.advanceTimersByTime(15_000)
            })
            expect(result.current.isScanning).toBe(false)
            expect(stops[1]).toHaveBeenCalled()
        } finally {
            vi.useRealTimers()
        }
    })

    test('merges devices from BLE and USB providers into one list', () => {
        let bleObserver: { next: (e: unknown) => void } = { next: () => {} }
        let usbObserver: { next: (e: unknown) => void } = { next: () => {} }

        const bleProvider = {
            manufacturer: 'ledger' as const,
            transportType: 'ble' as const,
            scan: vi.fn((onDevice, _onError) => {
                bleObserver = { next: onDevice as (e: unknown) => void }
                return () => {}
            }),
            connect: vi.fn(),
            isSupported: async () => true,
        }
        const usbProvider = {
            manufacturer: 'ledger' as const,
            transportType: 'usb' as const,
            scan: vi.fn((onDevice, _onError) => {
                usbObserver = { next: onDevice as (e: unknown) => void }
                return () => {}
            }),
            connect: vi.fn(),
            isSupported: async () => true,
        }

        const { result } = renderHook(() =>
            useLedgerConnection([bleProvider, usbProvider]),
        )
        act(() => result.current.startScan())

        act(() => {
            bleObserver.next({
                id: 'b1',
                name: 'Nano X',
                manufacturer: 'ledger',
                transportType: 'ble',
                model: 'nanoX',
                rssi: -50,
            })
        })
        act(() => {
            usbObserver.next({
                id: 'u1',
                name: 'Nano S Plus',
                manufacturer: 'ledger',
                transportType: 'usb',
                model: 'nanoSPlus',
                rssi: null,
            })
        })

        expect(result.current.devices).toHaveLength(2)
        expect(result.current.devices.map(d => d.transportType).sort()).toEqual(
            ['ble', 'usb'],
        )
    })
})
