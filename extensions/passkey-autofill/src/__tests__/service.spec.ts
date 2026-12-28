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

vi.mock('react-native', () => ({
    Platform: { OS: 'ios' },
}))

import { Platform } from 'react-native'
import { PasskeyAutofillService } from '../service'
import type { PasskeyAutofillNativeAPI } from '../service'

const setPlatform = (os: 'ios' | 'android') => {
    ;(Platform as { OS: string }).OS = os
}

// Builds a native API double. Pass only the methods a test cares about;
// omitted optional methods exercise the absent-method fallback path.
const makeNative = (
    overrides: Partial<PasskeyAutofillNativeAPI> = {},
): PasskeyAutofillNativeAPI =>
    ({
        setMasterKey: vi.fn().mockResolvedValue(undefined),
        setMainKeyId: vi.fn().mockResolvedValue(undefined),
        setHdRootKeyId: vi.fn().mockResolvedValue(undefined),
        configureIntentActions: vi.fn().mockResolvedValue(undefined),
        clearCredentials: vi.fn().mockResolvedValue(undefined),
        deleteCredential: vi.fn().mockResolvedValue(undefined),
        isProviderActive: vi.fn().mockResolvedValue(true),
        openProviderSettings: vi.fn().mockResolvedValue(true),
        addListener: vi.fn(() => ({ remove: vi.fn() })),
        ...overrides,
    }) as PasskeyAutofillNativeAPI

describe('PasskeyAutofillService', () => {
    it('forwards the authorized parent for new registrations', async () => {
        const setRegistrationParentKeyId = vi.fn().mockResolvedValue(undefined)
        const service = new PasskeyAutofillService(
            makeNative({ setRegistrationParentKeyId }),
        )

        await service.setRegistrationParentKeyId('wallet-root')
        await service.setRegistrationParentKeyId('')

        expect(setRegistrationParentKeyId.mock.calls).toEqual([
            ['wallet-root'],
            [''],
        ])
    })

    beforeEach(() => setPlatform('ios'))
    afterEach(() => vi.clearAllMocks())

    describe('an identity store that never answers', () => {
        const never = () => vi.fn(() => new Promise<never>(() => {}))

        beforeEach(() => vi.useFakeTimers())
        afterEach(() => vi.useRealTimers())

        it.each([
            'isProviderActive',
            'refreshCredentialIdentities',
            'clearCredentials',
            'deleteCredential',
        ] as const)('%s rejects instead of waiting forever', async method => {
            const service = new PasskeyAutofillService(
                makeNative({ [method]: never() }),
            )

            const settled = expect(service[method]('id')).rejects.toThrow(
                method,
            )
            await vi.advanceTimersByTimeAsync(3000)

            await settled
        })

        it('leaves Android calls without a limit', async () => {
            setPlatform('android')
            const service = new PasskeyAutofillService(
                makeNative({ clearCredentials: never() }),
            )
            const settled = vi.fn()

            void service.clearCredentials().then(settled, settled)
            await vi.advanceTimersByTimeAsync(3000)

            expect(settled).not.toHaveBeenCalled()
        })
    })

    describe('key material handling', () => {
        it('hands the master key to native as raw bytes, unchanged', async () => {
            const native = makeNative()
            const service = new PasskeyAutofillService(native)
            const secret = new Uint8Array([0xde, 0xad, 0xbe, 0xef])

            await service.setMasterKey(secret)

            expect(native.setMasterKey).toHaveBeenCalledWith(secret)
        })

        it('returns the native copy of the master key, or null when there is none', async () => {
            const key = new Uint8Array(32).fill(4)
            const readMasterKey = vi
                .fn()
                .mockResolvedValueOnce(key)
                .mockResolvedValueOnce(null)
            const service = new PasskeyAutofillService(
                makeNative({ readMasterKey }),
            )

            await expect(service.readMasterKey()).resolves.toEqual(key)
            await expect(service.readMasterKey()).resolves.toBeNull()
        })

        it.each([undefined, 'text', new Uint8Array(16)])(
            'never takes %s for an absent master key copy',
            async value => {
                const service = new PasskeyAutofillService(
                    makeNative({
                        readMasterKey: vi.fn().mockResolvedValue(value),
                    }),
                )

                await expect(service.readMasterKey()).rejects.toThrow()
            },
        )

        it('rejects the master key read when the native module lacks it', async () => {
            const service = new PasskeyAutofillService(makeNative())

            await expect(service.readMasterKey()).rejects.toThrow()
        })

        it('hands the main key id to native unchanged', async () => {
            const setMainKeyId = vi.fn().mockResolvedValue(undefined)
            const service = new PasskeyAutofillService(
                makeNative({ setMainKeyId }),
            )

            await service.setMainKeyId('main-1')

            expect(setMainKeyId).toHaveBeenCalledWith('main-1')
        })
    })

    describe('absent native methods', () => {
        it('resolves getStoredCredentials to [] when the native module lacks it (Android)', async () => {
            const service = new PasskeyAutofillService(makeNative())

            await expect(service.getStoredCredentials()).resolves.toEqual([])
        })

        it('resolves isProviderActive to false when the native module lacks it', async () => {
            const native = makeNative()
            // Force the method to be absent.
            ;(native as { isProviderActive?: unknown }).isProviderActive =
                undefined
            const service = new PasskeyAutofillService(native)

            await expect(service.isProviderActive()).resolves.toBe(false)
        })

        it('resolves getMainKeyId to null when the native module lacks it', async () => {
            const native = makeNative()
            ;(native as { getMainKeyId?: unknown }).getMainKeyId = undefined
            const service = new PasskeyAutofillService(native)

            await expect(service.getMainKeyId()).resolves.toBeNull()
        })

        it('resolves getHdRootKeyId to null when the native module lacks it', async () => {
            const service = new PasskeyAutofillService(makeNative())

            await expect(service.getHdRootKeyId()).resolves.toBeNull()
        })
    })

    it('returns the natively stored HD root key id', async () => {
        const getHdRootKeyId = vi.fn().mockResolvedValue('root-1')
        const service = new PasskeyAutofillService(
            makeNative({ getHdRootKeyId }),
        )

        await expect(service.getHdRootKeyId()).resolves.toBe('root-1')
    })

    describe('configureIntentActions platform gating', () => {
        it('calls the native module on Android', async () => {
            const native = makeNative()
            setPlatform('android')
            const service = new PasskeyAutofillService(native)

            await service.configureIntentActions('GET_ACTION', 'CREATE_ACTION')

            expect(native.configureIntentActions).toHaveBeenCalledWith(
                'GET_ACTION',
                'CREATE_ACTION',
            )
        })

        it('no-ops on iOS (the extension is wired through entitlements there)', async () => {
            const native = makeNative()
            const service = new PasskeyAutofillService(native)

            await service.configureIntentActions('GET_ACTION', 'CREATE_ACTION')

            expect(native.configureIntentActions).not.toHaveBeenCalled()
        })
    })

    describe('pass-through calls', () => {
        it('forwards deleteCredential to native with the credential id', async () => {
            const native = makeNative()
            const service = new PasskeyAutofillService(native)

            await service.deleteCredential('cred-1')

            expect(native.deleteCredential).toHaveBeenCalledWith('cred-1')
        })

        it('forwards pruneAppLinks to native with the record identifier', async () => {
            const pruneAppLinks = vi.fn().mockResolvedValue(undefined)
            const service = new PasskeyAutofillService(
                makeNative({ pruneAppLinks }),
            )

            await service.pruneAppLinks('pera.login.abc')

            expect(pruneAppLinks).toHaveBeenCalledWith('pera.login.abc')
        })

        it('resolves pruneAppLinks when the native module predates the method', async () => {
            const service = new PasskeyAutofillService(makeNative({}))

            await expect(
                service.pruneAppLinks('pera.login.abc'),
            ).resolves.toBeUndefined()
        })

        it('returns the native isProviderActive / openProviderSettings results', async () => {
            const service = new PasskeyAutofillService(
                makeNative({
                    isProviderActive: vi.fn().mockResolvedValue(true),
                    openProviderSettings: vi.fn().mockResolvedValue(false),
                }),
            )

            await expect(service.isProviderActive()).resolves.toBe(true)
            await expect(service.openProviderSettings()).resolves.toBe(false)
        })
    })

    it('converts a synchronous throw from the native bridge into a promise rejection', async () => {
        const native = makeNative({
            isProviderActive: vi.fn(() => {
                throw new Error('bridge exploded')
            }),
        })
        const service = new PasskeyAutofillService(native)

        await expect(service.isProviderActive()).rejects.toThrow(
            'bridge exploded',
        )
    })

    describe('event subscriptions', () => {
        it('subscribes through native.addListener and returns its subscription', () => {
            const remove = vi.fn()
            const addListener = vi.fn(() => ({ remove }))
            const service = new PasskeyAutofillService(
                makeNative({ addListener }),
            )
            const cb = vi.fn()

            const sub = service.onPasskeyAdded(cb)

            expect(addListener).toHaveBeenCalledWith('onPasskeyAdded', cb)
            expect(sub.remove).toBe(remove)
        })

        it('returns a no-op subscription when native has no addListener', () => {
            const native = makeNative()
            ;(native as { addListener?: unknown }).addListener = undefined
            const service = new PasskeyAutofillService(native)

            const sub = service.onPasskeyAuthenticated(vi.fn())

            // Must be safely callable even though there is nothing to remove.
            expect(() => sub.remove()).not.toThrow()
        })
    })

    describe('autofill service status', () => {
        it('returns the native autofill-enabled result', async () => {
            const native = makeNative({
                isAutofillServiceActive: vi.fn(async () => true),
            })
            const service = new PasskeyAutofillService(native)

            await expect(service.isAutofillServiceActive()).resolves.toBe(true)
        })

        it('resolves openAutofillSettings to false when the native module predates the method', async () => {
            const native = makeNative({})
            const service = new PasskeyAutofillService(native)

            await expect(service.openAutofillSettings()).resolves.toBe(false)
        })

        it('rejects isAutofillServiceActive when the native module has no such capability', async () => {
            const native = makeNative({})
            const service = new PasskeyAutofillService(native)

            await expect(service.isAutofillServiceActive()).rejects.toThrow()
        })
    })

    describe('replacePasswordCredentialIdentities', () => {
        it('forwards the identities to the native module', async () => {
            const replacePasswordCredentialIdentities = vi.fn(
                async () => undefined,
            )
            const service = new PasskeyAutofillService(
                makeNative({ replacePasswordCredentialIdentities }),
            )

            await service.replacePasswordCredentialIdentities([
                {
                    recordIdentifier: 'pera.login.abc',
                    serviceIdentifier: 'example.com',
                    user: 'ada@example.com',
                },
            ])

            expect(replacePasswordCredentialIdentities).toHaveBeenCalledWith([
                {
                    recordIdentifier: 'pera.login.abc',
                    serviceIdentifier: 'example.com',
                    user: 'ada@example.com',
                },
            ])
        })

        it('resolves without throwing when the platform does not register it', async () => {
            const service = new PasskeyAutofillService(makeNative())

            await expect(
                service.replacePasswordCredentialIdentities([]),
            ).resolves.toBeUndefined()
        })
    })
})

describe('autofill picker bridge', () => {
    it('forwards a selection to the native module', async () => {
        const resolveAutofillPick = vi.fn(async () => undefined)
        const service = new PasskeyAutofillService(
            makeNative({ resolveAutofillPick }),
        )

        await service.resolveAutofillPick('pera.login.abc')

        expect(resolveAutofillPick).toHaveBeenCalledWith('pera.login.abc')
    })

    it('returns the native unlock result', async () => {
        const service = new PasskeyAutofillService(
            makeNative({ requestAutofillUnlock: vi.fn(async () => true) }),
        )

        await expect(service.requestAutofillUnlock()).resolves.toBe(true)
    })

    it('resolves unlock false when the native module has no such method', async () => {
        const service = new PasskeyAutofillService(makeNative({}))

        await expect(service.requestAutofillUnlock()).resolves.toBe(false)
    })

    it('does not throw when ready and cancel are absent', async () => {
        const service = new PasskeyAutofillService(makeNative({}))

        await expect(service.autofillPickerReady()).resolves.toBeUndefined()
        await expect(service.cancelAutofillPick()).resolves.toBeUndefined()
    })
})
