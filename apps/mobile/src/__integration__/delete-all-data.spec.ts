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

// Runs the real useDeleteAllData against the real store registry, so a store
// that never joined the registry keeps its state here exactly as it would in the app.

import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest'
import {
    act,
    cleanup,
    fireEvent,
    renderHook,
    screen,
    waitFor,
} from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { ThemeProvider } from '@rneui/themed'
import { DOUBLE_PRESS_GUARD_MS } from '@components/core/PWTouchableOpacity/PWTouchableOpacity'
import { Notifier } from 'react-native-notifier'
import { getDatabase } from '@perawallet/wallet-core-database'
import { focusManager } from '@tanstack/react-query'
import { Decimal } from 'decimal.js'

// The default driver mock has no migration or key-value surface, so every wipe
// step that reaches them would log a failure; the in-memory driver implements them.
vi.unmock('@perawallet/wallet-extension-platform-driver')
vi.unmock('@perawallet/wallet-extension-platform')
vi.unmock('@perawallet/wallet-core-site-safety')
// The accelerometer it listens to has no test double.
vi.mock('@modules/security/hooks/useShakeToLockHandler', () => ({
    useShakeToLockHandler: () => {},
}))

import {
    setCardSession,
    useCardSessionStore,
} from '@perawallet/wallet-core-card'
import { listSecretIds } from '@perawallet/wallet-core-kms'
import {
    accountsChainAdapters,
    fetchAndPersistAccount,
    getAccountChainStateRow,
    rehydrateAccountsStore,
    useAccountsStore,
} from '@perawallet/wallet-core-accounts'
import {
    clearRegistrationQueuesForTests,
    deviceIdForDeployment,
    ensureDeviceSecret,
    readDeviceSecretHeader,
    readDeviceSecretStatus,
    RegistrationsPausedError,
    useDeviceRegistration,
    useDeviceStore,
} from '@perawallet/wallet-core-device'
import { usePinCode } from '@perawallet/wallet-core-security'
import {
    ensurePhishingListsSeeded,
    usePhishingListStore,
} from '@perawallet/wallet-core-site-safety'
import { useSettingsStore } from '@perawallet/wallet-core-settings'
import {
    setDeviceSecretProvider,
    withLock,
} from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    getMasterKeyDestroyCount,
    storage as keystoreStorage,
} from '@test-utils/algorand-keystore-test'
import { http, HttpResponse, server } from '@test-utils/msw-server'
import {
    createQueryClientWrapper,
    getTestTheme,
    render,
} from '@test-utils/render'
import {
    setupTestDatabase,
    teardownTestDatabase,
} from '@test-utils/database-setup'
import {
    clearPendingWipe,
    readPendingWipe,
    useDeleteAllData,
} from '@hooks/useDeleteAllData'
import { useDeviceAccountRegistrations } from '@hooks/useDeviceAccountRegistrations'
import { useAutoLockListener } from '@modules/security/components/AutoLockGuard/useAutoLockListener'
import { useDuressWipe } from '@modules/security/hooks/useDuressWipe'
import { SecureBackupAccountKind } from '@perawallet/wallet-core-backup'
import { useUndeliveredSignRequestsStore } from '@perawallet/wallet-core-multisig'
import { useCameraTabResultStore } from '@components/CameraTabResult/useCameraTabResultStore'
import { useAssetListViewStore } from '@modules/accounts/hooks/useAssetListViewStore'
import { useBottomSheetStore } from '@modules/bottom-sheet/store/bottomSheetStore'
import { useAsbImportFlowStore } from '@modules/onboarding/hooks/asbImportFlowStore'
import { useWebViewStore } from '@modules/webview/hooks/useWebViewStore'
import { useWipeRecoveryStore } from '@hooks/useWipeRecoveryStore'
import { BottomSheetManager } from '@modules/bottom-sheet'
import { useLeftoverDataStore } from '@modules/settings/hooks/useLeftoverDataStore'
import { createLeftoverDataRetry } from '@modules/settings/utils/leftoverDataRetry'
import { leftoverDataSheetRequest } from '@modules/settings/utils/leftoverDataSheet'
import { useLockScreen } from '@modules/security/components/AutoLockGuard/useLockScreen'

const wipe = async () => {
    const { result } = renderHook(() => useDeleteAllData(), {
        wrapper: createQueryClientWrapper(),
    })
    await act(() => result.current.deleteAllData())
}

const duressWipe = async () => {
    const { result } = renderHook(() => useDuressWipe(), {
        wrapper: createQueryClientWrapper(),
    })
    await act(() => result.current.performDuressWipe())
}

// A real relaunch ends the process, and with it the wipe that hangs, its locks
// and its pause. Here they stay, so the resumed wipe waits for them for a second.
const RELAUNCH_TIMEOUT_MS = 5000

const stallPasskeyClear = () => {
    let resume = () => {}
    const stalled = new Promise<void>(resolve => {
        resume = resolve
    })
    const spy = vi
        .spyOn(getProvider().passkeyAutofill, 'clearCredentials')
        .mockReturnValueOnce(stalled)
    return { spy, resume }
}

const REAL_ACCOUNT_ID = 'real-account'
const ACCOUNT_STORAGE_KEY = 'accounts-store'

const readConsent = () =>
    useSettingsStore.getState().getPreference('analyticsConsent')

describe('delete-all-data', () => {
    beforeAll(async () => {
        await setupTestDatabase()
        await rehydrateAccountsStore()
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    afterAll(async () => {
        await teardownTestDatabase()
    })

    it('Given an ASB import abandoned after decryption, when delete-all-data runs, then the decrypted key is zeroed and the import state is gone', async () => {
        const privateKey = new Uint8Array(64).fill(7)
        useAsbImportFlowStore.getState().setPayload({
            accounts: [
                {
                    address: 'ASB_IMPORT_ADDRESS',
                    name: null,
                    kind: SecureBackupAccountKind.Single,
                    privateKey,
                },
            ],
            unreadableAccountCount: 0,
            providerName: null,
            deviceId: null,
        })

        await wipe()

        const state = useAsbImportFlowStore.getState()
        expect(state.payload).toBeNull()
        expect(state.selectedAddresses).toEqual([])
        expect(privateKey.every(byte => byte === 0)).toBe(true)
    })

    it('Given an answer about analytics, when delete-all-data runs, then the next wallet is asked again', async () => {
        useSettingsStore.getState().setPreference('analyticsConsent', 'granted')

        await wipe()

        expect(readConsent()).toBeNull()
    })

    it('Given the phishing lists on the device, when delete-all-data runs, then they are still there', async () => {
        const list = {
            deny: 'listed-phish.example',
            allow: '',
            impersonationTargets: '',
            addresses: '',
        }
        await ensurePhishingListsSeeded({
            loadSnapshot: async () => ({
                generatedAt: '2026-01-01T00:00:00.000Z',
                sources: {
                    metamask: list,
                    polkadot: list,
                    'mew-darklist': { ...list, deny: '' },
                },
            }),
        })
        const sources = usePhishingListStore.getState().sources
        expect(sources.metamask).toBeDefined()

        await wipe()

        expect(usePhishingListStore.getState().sources).toEqual(sources)
        expect(
            await getDatabase().values('SELECT * FROM phishing_list_domains'),
        ).toHaveLength(2)
    })

    it('Given UI state left by the previous wallet, when delete-all-data runs, then each store is back to its initial state', async () => {
        useCameraTabResultStore.getState().showResult('account-imported')
        useAssetListViewStore.getState().toggleGroupExpanded('group-1')
        useWebViewStore.getState().pushWebView({ url: 'https://example.com' })
        useUndeliveredSignRequestsStore.getState().markUndelivered('sr-1')

        await wipe()

        expect(useCameraTabResultStore.getState().result).toBeNull()
        expect(useAssetListViewStore.getState().expandedGroupIds).toEqual([])
        expect(useWebViewStore.getState().openWebViews).toEqual([])
        expect(
            useUndeliveredSignRequestsStore.getState().signRequestIds,
        ).toEqual([])
    })

    it.each([
        ['delete-all-data', wipe],
        ['a duress wipe', duressWipe],
    ])(
        'Given a card session on two networks, when %s runs, then neither is left',
        async (_name, run) => {
            const tokens = { accessToken: 'a', refreshToken: 'r' }
            await setCardSession(tokens, {
                chainId: 'algorand',
                networkId: 'mainnet',
            })
            await setCardSession(tokens, {
                chainId: 'algorand',
                networkId: 'testnet',
            })
            expect(listSecretIds('baanx-')).toHaveLength(4)

            await run()

            expect(listSecretIds('baanx-')).toEqual([])
            expect(
                useCardSessionStore.getState().authenticatedScopeKeys,
            ).toEqual([])
        },
    )

    it('Given a mounted sheet host, when delete-all-data runs, then the host stays registered so the delete-success sheet can present', async () => {
        useBottomSheetStore.getState().registerBottomSheetHost()

        await wipe()

        expect(useBottomSheetStore.getState().hostCount).toBe(1)
    })

    it('Given a sealed record and a flat record a migration left behind, when delete-all-data runs, then both are gone and the master key is destroyed', async () => {
        const sealed = JSON.stringify({ iv: 'AAAA', content: 'AAAA' })
        keystoreStorage.set('m/seed-1', sealed)
        keystoreStorage.set('flat-leftover', sealed)
        const destroyedBefore = getMasterKeyDestroyCount()

        await wipe()

        expect(keystoreStorage.getAllKeys()).toEqual([])
        expect(getMasterKeyDestroyCount() - destroyedBefore).toBe(1)
    })

    it('Given an account read in flight, when delete-all-data runs before it answers, then the address is not saved again', async () => {
        const address = 'REAL_ACCOUNT_ADDRESS'
        const scope = { chainId: 'algorand', networkId: 'mainnet' } as const
        let answer = () => {}
        const fetchAccountState = vi
            .spyOn(accountsChainAdapters.get('algorand'), 'fetchAccountState')
            .mockImplementation(async () => {
                await new Promise<void>(resolve => {
                    answer = resolve
                })
                return {
                    nativeBalanceBaseUnits: new Decimal(1),
                    chainState: {
                        family: 'algorand',
                        minBalance: new Decimal(0),
                        status: 'Offline',
                        totalAssetsOptedIn: 0,
                        totalCreatedAssets: 0,
                        totalAppsOptedIn: 0,
                    },
                    holdings: [{ assetId: '0', amount: new Decimal(1) }],
                    observedCursor: null,
                }
            })
        const read = fetchAndPersistAccount(address, scope)
        await waitFor(() => expect(fetchAccountState).toHaveBeenCalled())

        await wipe()
        answer()
        await Promise.allSettled([read])

        expect(
            await getAccountChainStateRow({ accountAddress: address, scope }),
        ).toBeUndefined()
    })

    it('Given a wipe, when a wallet is made afterwards in the same run, then what is read about it is saved', async () => {
        const { result } = renderHook(() => useDuressWipe(), {
            wrapper: createQueryClientWrapper(),
        })
        await act(() => result.current.performDuressWipe())
        const address =
            useAccountsStore.getState().accounts[0]?.chains.algorand?.address
        const scope = { chainId: 'algorand', networkId: 'mainnet' } as const
        vi.spyOn(
            accountsChainAdapters.get('algorand'),
            'fetchAccountState',
        ).mockResolvedValue({
            nativeBalanceBaseUnits: new Decimal(1),
            chainState: {
                family: 'algorand',
                minBalance: new Decimal(0),
                status: 'Offline',
                totalAssetsOptedIn: 0,
                totalCreatedAssets: 0,
                totalAppsOptedIn: 0,
            },
            holdings: [{ assetId: '0', amount: new Decimal(1) }],
            observedCursor: null,
        })

        await fetchAndPersistAccount(address!, scope)

        const row = await getAccountChainStateRow({
            accountAddress: address!,
            scope,
        })
        expect(row?.nativeBalance).toEqual(new Decimal(1))
    })

    it('Given a wipe the process died in after the keystore went, when the app relaunches, then the wipe finishes before the lock check and no account is left', async () => {
        useAccountsStore.getState().setAccounts([
            {
                id: REAL_ACCOUNT_ID,
                name: 'Savings',
                custody: { kind: 'watch' },
                chains: { algorand: { address: 'REAL_ACCOUNT_ADDRESS' } },
            },
        ])
        const { spy: stall, resume } = stallPasskeyClear()
        const { result: interrupted, unmount } = renderHook(
            () => useDeleteAllData(),
            { wrapper: createQueryClientWrapper() },
        )
        const hanging = interrupted.current.deleteAllData()
        await waitFor(() => expect(stall).toHaveBeenCalled())
        unmount()

        expect(readPendingWipe()).toBe('delete-all')
        expect(useAccountsStore.getState().accounts).toHaveLength(1)

        const { result: relaunched } = renderHook(() => useAutoLockListener(), {
            wrapper: createQueryClientWrapper(),
        })
        await waitFor(() => expect(relaunched.current.isChecking).toBe(false), {
            timeout: RELAUNCH_TIMEOUT_MS,
        })

        expect(useAccountsStore.getState().accounts).toEqual([])
        expect(
            getProvider().keyValueStorage.getItem(ACCOUNT_STORAGE_KEY) ?? '',
        ).not.toContain(REAL_ACCOUNT_ID)
        expect(readPendingWipe()).toBeNull()
        expect(relaunched.current.isLocked).toBe(false)

        resume()
        await hanging
    })

    it('Given an interrupted duress wipe, when a fresh guard starts with rehydrated accounts, then it completes the wipe and persists only the decoy', async () => {
        const storage = getProvider().keyValueStorage
        useAccountsStore.getState().setAccounts([
            {
                id: REAL_ACCOUNT_ID,
                name: 'Savings',
                custody: { kind: 'watch' },
                chains: { algorand: { address: 'REAL_ACCOUNT_ADDRESS' } },
            },
        ])
        const accountsBeforeWipe = storage.getItem(ACCOUNT_STORAGE_KEY)
        expect(accountsBeforeWipe).toContain(REAL_ACCOUNT_ID)

        const { result: pin } = renderHook(() => usePinCode())
        await act(() => pin.current.savePin('123456'))
        await expect(pin.current.checkPinEnabled()).resolves.toBe(true)

        const { spy: stall, resume } = stallPasskeyClear()
        const { result: interrupted, unmount } = renderHook(
            () => useDuressWipe(),
            { wrapper: createQueryClientWrapper() },
        )
        const hanging = interrupted.current.performDuressWipe()
        await waitFor(() => expect(stall).toHaveBeenCalledTimes(1))
        unmount()

        expect(readPendingWipe()).toBe('duress')
        await expect(pin.current.checkPinEnabled()).resolves.toBe(false)

        useAccountsStore.getState().resetState()
        storage.setItem(ACCOUNT_STORAGE_KEY, accountsBeforeWipe!)
        await rehydrateAccountsStore()
        expect(useAccountsStore.getState().accounts[0]?.id).toBe(
            REAL_ACCOUNT_ID,
        )

        // A relaunch reads the stored answer before the rest of the wipe runs.
        expect(readConsent()).toBe('denied')

        const { result: relaunched } = renderHook(() => useAutoLockListener(), {
            wrapper: createQueryClientWrapper(),
        })
        await waitFor(() => expect(relaunched.current.isChecking).toBe(false), {
            timeout: RELAUNCH_TIMEOUT_MS,
        })

        const accounts = useAccountsStore.getState().accounts
        expect(accounts).toHaveLength(1)
        expect(accounts[0].id).not.toBe(REAL_ACCOUNT_ID)
        expect(accounts[0].custody).toMatchObject({
            kind: 'local',
            seed: 'bip39',
        })
        expect(readConsent()).toBe('denied')
        const persisted = storage.getItem(ACCOUNT_STORAGE_KEY) ?? ''
        expect(persisted).toContain(accounts[0].id)
        expect(persisted).not.toContain(REAL_ACCOUNT_ID)
        expect(readPendingWipe()).toBeNull()
        expect(relaunched.current.isLocked).toBe(false)

        resume()
        await hanging
    })
})

describe('delete-all-data on a registered device', () => {
    type Sent = {
        method: string
        id?: string
        pushToken?: string
        accounts?: unknown[]
        secret: string | null
        cacheControl: string | null
        keysLeft: number
    }
    const sent: Sent[] = []
    const deletions = () => sent.filter(({ method }) => method === 'DELETE')
    const registrations = () => sent.filter(({ method }) => method === 'POST')

    const record = async (request: Request): Promise<Sent> => {
        const body = (await request.json()) as {
            id?: string
            push_token?: string
            accounts?: unknown[]
        }
        const entry = {
            method: request.method,
            id: body.id,
            pushToken: body.push_token,
            accounts: body.accounts,
            secret: request.headers.get('X-Device-Secret'),
            cacheControl: request.headers.get('Cache-Control'),
            keysLeft: keystoreStorage.getAllKeys().length,
        }
        sent.push(entry)
        return entry
    }

    const serve = ({
        onDelete = () => new HttpResponse(null, { status: 204 }),
        onRegister = ({ id }) => HttpResponse.json({ id: id ?? 'NEW-DEVICE' }),
    }: {
        onDelete?: (entry: Sent) => Response
        onRegister?: (entry: Sent) => Response | Promise<Response>
    } = {}) => {
        const register = async ({ request }: { request: Request }) =>
            onRegister(await record(request))
        server.use(
            http.delete('*/api/v3/devices', async ({ request }) =>
                onDelete(await record(request)),
            ),
            http.post('*/api/v3/devices', register),
            http.post('*/api/v4/devices/', register),
        )
    }

    const mountRegistrar = () =>
        renderHook(
            () => useDeviceRegistration(useDeviceAccountRegistrations()),
            { wrapper: createQueryClientWrapper() },
        )

    const setAccount = () =>
        useAccountsStore.getState().setAccounts([
            {
                id: REAL_ACCOUNT_ID,
                name: 'Savings',
                custody: { kind: 'watch' },
                chains: { algorand: { address: 'REAL_ACCOUNT_ADDRESS' } },
            },
        ])

    const holdCommit = () => {
        const { secrets } = getProvider().key.store
        if (!secrets) throw new Error('This key store keeps no secrets')
        const put = secrets.put.bind(secrets)
        const committed: unknown[] = []
        let start = () => {}
        let finish = () => {}
        const started = new Promise<void>(resolve => {
            start = resolve
        })
        const held = new Promise<void>(resolve => {
            finish = resolve
        })
        vi.spyOn(secrets, 'put').mockImplementationOnce(
            async (value, options) => {
                // The caller zeroes its buffer, so this keeps a copy.
                const bytes = Uint8Array.from(value as Uint8Array)
                start()
                await held
                const id = await put(bytes, options)
                committed.push(id)
                return id
            },
        )
        return { started, finish, committed: () => committed }
    }

    const secretRecords = () =>
        keystoreStorage
            .getAllKeys()
            .filter(key => key.includes('device-secret'))

    beforeAll(async () => {
        await setupTestDatabase()
        await rehydrateAccountsStore()
    })

    beforeEach(() => {
        sent.length = 0
        clearRegistrationQueuesForTests()
        useAccountsStore.getState().setAccounts([])
        useDeviceStore.getState().resetState()
        setDeviceSecretProvider(readDeviceSecretHeader)
    })

    afterEach(() => {
        cleanup()
        vi.restoreAllMocks()
    })

    afterAll(async () => {
        await teardownTestDatabase()
    })

    it('Given a secret per deployment, when delete-all-data runs, then each device is deleted with its own secret once the keys are gone', async () => {
        serve()
        useDeviceStore.getState().setDeviceID('live', 'LIVE-ID')
        useDeviceStore.getState().setDeviceID('developer', 'DEV-ID')
        await ensureDeviceSecret('live')
        await ensureDeviceSecret('developer')
        const live = await readDeviceSecretHeader('live')
        const developer = await readDeviceSecretHeader('developer')
        expect(live).toMatch(/^[0-9a-f]{64}$/)

        await wipe()

        const common = {
            method: 'DELETE',
            pushToken: undefined,
            accounts: undefined,
            cacheControl: 'no-store',
            keysLeft: 0,
        }
        expect(sent).toHaveLength(2)
        expect(sent).toEqual(
            expect.arrayContaining([
                { ...common, id: 'LIVE-ID', secret: live },
                { ...common, id: 'DEV-ID', secret: developer },
            ]),
        )
        expect(secretRecords()).toEqual([])
        expect(useDeviceStore.getState()).toMatchObject({
            secretDeployments: [],
            secretRegistration: {},
        })
    })

    it('Given no secret, when the developer delete fails, then the live device is still deleted, both without the header', async () => {
        serve({
            onDelete: ({ id }) =>
                new HttpResponse(null, { status: id === 'DEV-ID' ? 500 : 204 }),
        })
        useDeviceStore.getState().setDeviceID('live', 'LIVE-ID')
        useDeviceStore.getState().setDeviceID('developer', 'DEV-ID')

        await wipe()

        // The failed one is tried again, as every delete was before.
        expect(sent.map(({ id }) => id).sort()).toEqual([
            'DEV-ID',
            'DEV-ID',
            'LIVE-ID',
        ])
        expect(sent.every(({ secret }) => secret === null)).toBe(true)
        expect(readPendingWipe()).toBeNull()
    })

    it('Given a server that holds another secret, when delete-all-data runs, then the delete goes out once more without it', async () => {
        serve({
            onDelete: ({ secret }) =>
                secret === null
                    ? new HttpResponse(null, { status: 204 })
                    : HttpResponse.json(
                          {
                              error: 'Refused',
                              details: { code: 'device_secret_mismatch' },
                          },
                          { status: 422 },
                      ),
        })
        useDeviceStore.getState().setDeviceID('live', 'LIVE-ID')
        await ensureDeviceSecret('live')
        const secret = await readDeviceSecretHeader('live')

        await wipe()

        expect(deletions().map(each => each.secret)).toEqual([secret, null])
    })

    it('Given a wipe that stopped after the keys went, when it resumes, then the device is deleted without the header', async () => {
        serve()
        useDeviceStore.getState().setDeviceID('live', 'LIVE-ID')
        await ensureDeviceSecret('live')
        await getProvider().key.store.remove('device-secret/live')
        expect(await readDeviceSecretStatus('live')).toBe('lost')

        await wipe()

        expect(deletions()).toMatchObject([{ id: 'LIVE-ID', secret: null }])
        expect(useDeviceStore.getState().secretDeployments).toEqual([])
    })

    it('Given a first registration and a new secret on their way, when delete-all-data runs, then the new device is deleted and no secret is left', async () => {
        let answer = () => {}
        const held = new Promise<void>(resolve => {
            answer = resolve
        })
        serve({
            onRegister: async () => {
                await held
                return HttpResponse.json({ id: 'NEW-DEVICE' })
            },
        })
        setAccount()
        const { unmount } = mountRegistrar()
        await waitFor(() => expect(registrations()).toHaveLength(1))
        unmount()
        const commit = holdCommit()
        const made = ensureDeviceSecret('live').catch((error: unknown) => error)
        await commit.started

        const wiped = wipe()
        await new Promise(resolve => setTimeout(resolve, 50))
        commit.finish()
        expect(await made).toBeInstanceOf(RegistrationsPausedError)
        expect(commit.committed()).toEqual(['device-secret/live'])
        await new Promise(resolve => setTimeout(resolve, 50))
        expect(deletions()).toEqual([])
        answer()
        await wiped

        expect(deletions()).toMatchObject([{ id: 'NEW-DEVICE' }])
        expect(sent.at(-1)?.method).toBe('DELETE')
        expect(
            deviceIdForDeployment(useDeviceStore.getState(), 'live'),
        ).toBeNull()
        expect(secretRecords()).toEqual([])
        expect(useDeviceStore.getState().secretDeployments).toEqual([])
    })

    it('Given a secret whose commit ends only after the keys went, when delete-all-data runs, then neither record nor marker is left', async () => {
        serve()
        const commit = holdCommit()
        const made = ensureDeviceSecret('live').catch((error: unknown) => error)
        await commit.started
        let keysWhenCommitting: string[] | undefined
        vi.spyOn(
            getProvider().passkeyAutofill,
            'clearCredentials',
        ).mockImplementationOnce(async () => {
            keysWhenCommitting = keystoreStorage.getAllKeys()
            commit.finish()
        })

        await wipe()

        expect(keysWhenCommitting).toEqual([])
        expect(commit.committed()).toEqual(['device-secret/live'])
        expect(await made).toBeInstanceOf(RegistrationsPausedError)
        expect(secretRecords()).toEqual([])
        expect(useDeviceStore.getState()).toMatchObject({
            secretDeployments: [],
            secretRegistration: {},
        })
        expect(readPendingWipe()).toBeNull()
    })

    it('Given a server that fails once, when delete-all-data runs, then the device is deleted on the second attempt, with the secret on both', async () => {
        serve({
            onDelete: () =>
                new HttpResponse(null, {
                    status: deletions().length === 1 ? 503 : 204,
                }),
        })
        useDeviceStore.getState().setDeviceID('live', 'LIVE-ID')
        await ensureDeviceSecret('live')
        const secret = await readDeviceSecretHeader('live')

        await wipe()

        expect(deletions().map(each => each.secret)).toEqual([secret, secret])
    })

    it('Given a server that keeps failing and asks to wait, when delete-all-data runs, then the wipe goes on after five seconds', async () => {
        serve({
            onDelete: () =>
                new HttpResponse(null, {
                    status: 503,
                    headers: { 'Retry-After': '5' },
                }),
        })
        useDeviceStore.getState().setDeviceID('live', 'LIVE-ID')
        const startedAt = Date.now()

        await wipe()

        const tookMs = Date.now() - startedAt
        expect(tookMs).toBeGreaterThanOrEqual(4900)
        expect(tookMs).toBeLessThan(7000)
        expect(readPendingWipe()).toBeNull()
    })

    it('Given a mounted registrar, when the accounts cannot be cleared, then the failed wipe never registers them again', async () => {
        serve()
        useDeviceStore.getState().setDeviceID('live', 'LIVE-ID')
        setAccount()
        mountRegistrar()
        await waitFor(() => expect(registrations()).toHaveLength(1))
        expect(registrations()[0].accounts).toHaveLength(1)
        sent.length = 0
        vi.spyOn(
            useAccountsStore.persist,
            'clearStorage',
        ).mockImplementationOnce(() => {
            throw new Error('disk full')
        })

        await expect(wipe()).rejects.toThrow()

        await new Promise(resolve => setTimeout(resolve, 50))
        expect(useAccountsStore.getState().accounts).toEqual([])
        expect(registrations()).toEqual([])
        clearPendingWipe()
    })

    it('Given an update on its way, when delete-all-data runs, then the delete follows it and no push token comes back', async () => {
        let answer = () => {}
        const held = new Promise<void>(resolve => {
            answer = resolve
        })
        serve({
            onRegister: async ({ id }) => {
                await held
                return HttpResponse.json({ id })
            },
        })
        useDeviceStore.getState().setDeviceID('live', 'LIVE-ID')
        useDeviceStore.getState().setPushToken('PUSH')
        setAccount()
        const { unmount } = mountRegistrar()
        await waitFor(() => expect(registrations()).toHaveLength(1))
        unmount()

        const wiped = wipe()
        await new Promise(resolve => setTimeout(resolve, 50))
        expect(deletions()).toEqual([])
        answer()
        await wiped

        expect(sent).toMatchObject([
            { method: 'POST', id: 'LIVE-ID', pushToken: 'PUSH' },
            { method: 'DELETE', id: 'LIVE-ID' },
        ])
        expect(useDeviceStore.getState().pushToken).toBeNull()
    })

    it('Given a mounted registrar, when the app comes to the foreground in the middle of a wipe, then nothing registers until it is over, and then the empty app registers anew', async () => {
        serve()
        useDeviceStore.getState().setDeviceID('live', 'LIVE-ID')
        setAccount()
        mountRegistrar()
        await waitFor(() => expect(registrations()).toHaveLength(1))
        sent.length = 0
        let secretDuringWipe: unknown
        vi.spyOn(
            getProvider().connections.store,
            'clear',
        ).mockImplementationOnce(async () => {
            useDeviceStore.getState().setRegistrationPending('live', true)
            await new Promise(resolve => setTimeout(resolve, 20))
            focusManager.setFocused(false)
            focusManager.setFocused(true)
            secretDuringWipe = await ensureDeviceSecret('live').catch(
                (error: unknown) => error,
            )
            await new Promise(resolve => setTimeout(resolve, 20))
        })

        await wipe()
        expect(secretDuringWipe).toBeInstanceOf(RegistrationsPausedError)

        await waitFor(() =>
            expect(
                deviceIdForDeployment(useDeviceStore.getState(), 'live'),
            ).toBe('NEW-DEVICE'),
        )
        expect(sent).toMatchObject([
            { method: 'DELETE', id: 'LIVE-ID' },
            { method: 'POST', id: undefined, pushToken: '', secret: null },
        ])
        focusManager.setFocused(undefined)
    })

    it('Given another window waiting to make a secret, when delete-all-data runs, then its turn comes only once every store is cleared', async () => {
        serve()
        useDeviceStore.getState().setDeviceID('live', 'LIVE-ID')
        await ensureDeviceSecret('live')
        let markers: string[] | undefined
        let otherWindow: Promise<void> | undefined
        vi.spyOn(
            getProvider().passkeyAutofill,
            'clearCredentials',
        ).mockImplementationOnce(async () => {
            otherWindow = withLock('device-secret:live', async () => {
                markers = [...useDeviceStore.getState().secretDeployments]
            })
        })

        await wipe()
        await otherWindow

        expect(markers).toEqual([])
    })
})

describe('delete-all-data over a database that cannot be fully emptied', () => {
    const PIN = '123456'
    const DURESS_PIN = '654321'

    const rowCount = async (table: 'account_transactions' | 'transactions') =>
        (await getDatabase().values(`SELECT * FROM ${table}`)).length

    const seedRows = async () => {
        await getDatabase().run(
            `INSERT OR REPLACE INTO account_transactions (account_address, transaction_id, scope) VALUES ('REAL_ACCOUNT_ADDRESS', 'TX', 'algorand/mainnet')`,
        )
        await getDatabase().run(
            `INSERT OR REPLACE INTO account_added_tokens (account_address, scope, asset_id, added_at) VALUES ('REAL_ACCOUNT_ADDRESS', 'algorand/mainnet', '1', 1)`,
        )
    }

    const blockHistoryDeletes = async () => {
        await getDatabase().run(
            `CREATE TRIGGER block_history BEFORE DELETE ON account_transactions BEGIN SELECT RAISE(ABORT, 'blocked'); END`,
        )
    }

    const unblockHistoryDeletes = async () => {
        await getDatabase().run(`DROP TRIGGER IF EXISTS block_history`)
    }

    const seedWallet = async () => {
        useAccountsStore.getState().setAccounts([
            {
                id: REAL_ACCOUNT_ID,
                name: 'Savings',
                custody: { kind: 'watch' },
                chains: { algorand: { address: 'REAL_ACCOUNT_ADDRESS' } },
            },
        ])
        const { result } = renderHook(() => usePinCode())
        await act(() => result.current.saveDuressPin(null))
        await act(() => result.current.savePin(PIN))
        await act(() => result.current.saveDuressPin(DURESS_PIN))
        await seedRows()
    }

    // Every wallet has its own ids and address, and its own time of creation.
    const withoutWalletValues = (value: string) =>
        value
            .replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, 'ID')
            .replace(/\b[A-Z2-7]{58}\b/g, 'ADDRESS')
            .replace(/\b\d{13}\b/g, 'TIME')

    const storedEntries = () => {
        const { store } = getProvider().keyValueStorage as unknown as {
            store: Map<string, string>
        }
        return Object.fromEntries(
            [...store].map(([key, value]) => [key, withoutWalletValues(value)]),
        )
    }

    /** Each drain returns the analytics calls made since the one before. */
    const watchAnalytics = () => {
        const { analytics } = getProvider()
        const spies = [
            vi.spyOn(analytics, 'logEvent'),
            vi.spyOn(analytics, 'setCollectionEnabled'),
        ]
        return () =>
            spies.map(spy => {
                const calls = withoutWalletValues(
                    JSON.stringify(spy.mock.calls),
                )
                spy.mockClear()
                return calls
            })
    }

    const launchGuard = async () => {
        const { result } = renderHook(() => useAutoLockListener(), {
            wrapper: createQueryClientWrapper(),
        })
        await waitFor(() => expect(result.current.isChecking).toBe(false), {
            timeout: RELAUNCH_TIMEOUT_MS,
        })
        return result
    }

    /** Everything a coercer could be shown, watched for a whole run. */
    const watchForNotices = () => {
        const seen = { sheets: 0, retries: 0, recoveries: 0 }
        const stops = [
            useBottomSheetStore.subscribe(({ requests }) => {
                seen.sheets += requests.length
            }),
            useLeftoverDataStore.subscribe(({ retry }) => {
                if (retry) seen.retries += 1
            }),
            useWipeRecoveryStore.subscribe(isRequired => {
                if (isRequired) seen.recoveries += 1
            }),
        ]
        const toast = vi.spyOn(Notifier, 'showNotification')
        return () => {
            stops.forEach(stop => stop())
            return { ...seen, toasts: toast.mock.calls.length }
        }
    }

    const NOTHING = { sheets: 0, retries: 0, recoveries: 0, toasts: 0 }

    beforeAll(async () => {
        await setupTestDatabase()
        await rehydrateAccountsStore()
    })

    beforeEach(() => {
        useAccountsStore.getState().setAccounts([])
        useBottomSheetStore.getState().registerBottomSheetHost()
    })

    afterEach(async () => {
        cleanup()
        vi.restoreAllMocks()
        await unblockHistoryDeletes()
        useBottomSheetStore.getState().resetState()
        useLeftoverDataStore.setState({ retry: null })
    })

    afterAll(async () => {
        await teardownTestDatabase()
    })

    it('Given a table that cannot be emptied, when delete-all-data runs, then everything else is gone, it says data was left, and a retry removes it', async () => {
        await seedWallet()
        await blockHistoryDeletes()
        const { result } = renderHook(() => useDeleteAllData(), {
            wrapper: createQueryClientWrapper(),
        })
        const { result: pin } = renderHook(() => usePinCode())

        let outcome: unknown
        await act(async () => {
            outcome = await result.current.deleteAllData()
        })

        expect(outcome).toEqual({ hasLeftoverData: true })
        expect(useAccountsStore.getState().accounts).toEqual([])
        await expect(pin.current.checkPinEnabled()).resolves.toBe(false)
        expect(keystoreStorage.getAllKeys()).toEqual([])
        expect(readPendingWipe()).toBeNull()
        expect(await rowCount('account_transactions')).toBe(1)
        expect(
            await getDatabase().values(`SELECT * FROM account_added_tokens`),
        ).toEqual([])

        const retry = createLeftoverDataRetry()
        await expect(retry.run()).resolves.toBe('failed')
        await unblockHistoryDeletes()
        await expect(retry.run()).resolves.toBe('cleared')
        expect(await rowCount('account_transactions')).toBe(0)
        retry.dispose()
    })

    it('Given the leftover notice, when the retry succeeds, then it can still be closed', async () => {
        await seedRows()
        useBottomSheetStore.getState().resetState()
        render(createElement(BottomSheetManager))
        const retry = createLeftoverDataRetry()
        act(() => {
            void useBottomSheetStore
                .getState()
                .request(leftoverDataSheetRequest(retry))
        })

        fireEvent.click(
            await screen.findByTestId(
                'settings_delete_all_incomplete_retry_button',
            ),
        )
        await waitFor(() =>
            expect(
                screen.queryByTestId(
                    'settings_delete_all_incomplete_retry_button',
                ),
            ).toBeNull(),
        )
        // The same button as Retry, which swallows a second press for a while.
        await new Promise(resolve => setTimeout(resolve, DOUBLE_PRESS_GUARD_MS))
        fireEvent.click(
            screen.getByTestId('settings_delete_all_incomplete_close_button'),
        )

        await waitFor(() =>
            expect(
                useBottomSheetStore
                    .getState()
                    .requests.some(request => request.isVisible),
            ).toBe(false),
        )
        expect(await rowCount('account_transactions')).toBe(0)
    })

    it.each([
        ['the duress wipe runs', duressWipe],
        [
            'an interrupted duress wipe is resumed',
            async () => {
                getProvider().keyValueStorage.setItem(
                    'wipe-in-progress',
                    'duress',
                )
                await launchGuard()
            },
        ],
        [
            'the duress PIN is entered',
            async () => {
                const QueryWrapper = createQueryClientWrapper()
                // The lock screen's error toast reads the theme.
                const { result } = renderHook(
                    () => useLockScreen({ onUnlock: vi.fn(), isLocked: false }),
                    {
                        wrapper: ({ children }: { children: ReactNode }) =>
                            createElement(
                                ThemeProvider,
                                { theme: getTestTheme() },
                                createElement(QueryWrapper, null, children),
                            ),
                    },
                )
                await act(() => result.current.handlePinComplete(DURESS_PIN))
            },
        ],
    ])(
        'Given a table that cannot be emptied, when %s, then nothing tells it apart from a clean wipe',
        async (_name, run) => {
            const drainAnalytics = watchAnalytics()
            await seedWallet()
            drainAnalytics()
            await run()
            await launchGuard()
            const clean = {
                entries: storedEntries(),
                analytics: drainAnalytics(),
            }
            cleanup()
            await seedWallet()
            drainAnalytics()
            await blockHistoryDeletes()
            const stopWatching = watchForNotices()

            await run()
            await launchGuard()

            expect(stopWatching()).toEqual(NOTHING)
            // The delete did fail, so the above is not true by default.
            expect(await rowCount('account_transactions')).toBe(1)
            expect(readPendingWipe()).toBeNull()
            const { accounts } = useAccountsStore.getState()
            expect(accounts).toHaveLength(1)
            expect(accounts[0].id).not.toBe(REAL_ACCOUNT_ID)
            expect({
                entries: storedEntries(),
                analytics: drainAnalytics(),
            }).toEqual(clean)
        },
    )

    it('Given a table that cannot be emptied, when the lock screen resets the app, then no notice or retry is raised', async () => {
        await seedWallet()
        const guard = await launchGuard()
        await blockHistoryDeletes()
        const stopWatching = watchForNotices()

        await act(() => guard.current.handleResetData())

        expect(stopWatching()).toEqual(NOTHING)
        expect(await rowCount('account_transactions')).toBe(1)
        expect(useAccountsStore.getState().accounts).toEqual([])
        expect(readPendingWipe()).toBeNull()
    })
})
