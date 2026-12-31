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
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { redactSensitiveContext } from '@perawallet/wallet-core-shared'

const handleAutoLockAlarmMock = vi.fn().mockResolvedValue(undefined)
const ensureOffscreenDocumentMock = vi.fn().mockResolvedValue(undefined)
const installConnectionsApprovalRouterMock = vi.fn()
const installConnectionsHeartbeatMock = vi.fn()
const handleIntegrityAlarmMock = vi.fn().mockResolvedValue(undefined)
const handleEnrolDeadlineAlarmMock = vi.fn().mockResolvedValue(undefined)
const isSessionUnlockedMock = vi.fn().mockResolvedValue(true)
const onLockStateChangedMock = vi.fn()
const installLockStateHostMock = vi.fn()
// Stands in for the list scripts/build.mjs bakes into the worker.
const installDappPageRequestRouteMock = vi.hoisted(() => {
    ;(
        globalThis as { __PERA_DAPP_PROVIDERS__?: readonly string[] }
    ).__PERA_DAPP_PROVIDERS__ = ['pera', 'solana']
    return vi.fn()
})
const loggerMock = vi.hoisted(() => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
}))

// The suite calls vi.resetModules() before each import, so a spy installed on
// the real logger would watch a stale instance.
vi.mock('@perawallet/wallet-core-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-shared')
    >()),
    logger: loggerMock,
}))

vi.mock('@perawallet/wallet-extension-vault-chrome/vault/autolock', () => ({
    getSessionKvAuthKey: vi.fn(),
    handleAutoLockAlarm: handleAutoLockAlarmMock,
    isSessionUnlocked: isSessionUnlockedMock,
    onLockStateChanged: onLockStateChangedMock,
}))

// index.ts pulls in the dapp relay + passkey relay wiring, which is out of
// scope here — only the onAlarm dispatch (heartbeat, integrity, auto-lock) is under
// test, so those classes are stubbed to inert no-ops.
vi.mock('@perawallet/wallet-core-browser-runtime', () => ({
    ApprovalWindowBridge: class {
        listen = vi.fn()
    },
    PasskeyRouter: class {
        listen = vi.fn()
    },
    CONNECTIONS_CONTROL_SCOPE: 'pera-connections-control',
    installLockStateHost: installLockStateHostMock,
    installKvAuthKeyHost: vi.fn(),
    // connect-modal-pair.ts (pulled in transitively via ../index) imports
    // this guard directly — omitting it here is a trap: it's only touched
    // once a test actually delivers a message through the SW's listeners,
    // so a currently-green suite can still throw vitest's "no export
    // defined on mock" the moment a future test does that.
    isWcPagePairMessage: vi.fn().mockReturnValue(false),
}))

vi.mock('@perawallet/wallet-extension-platform-chrome', () => ({
    DB_CONTROL_SCOPE: 'pera-db-control',
    ensureDeviceInstallationID: vi.fn(),
    startStorageProxyHost: vi.fn(),
    // ../push calls this at module scope via installPushHandlers; returning
    // null keeps it from reaching into the Firebase SDK during this suite.
    getFirebaseApp: vi.fn().mockReturnValue(null),
}))

vi.mock('@perawallet/wallet-core-config', () => ({
    // The entry point logs its resolved config identity at module scope, so
    // the mock has to carry `config` even though these tests only exercise
    // alarm routing.
    config: {
        appEnvironment: 'development',
        appBuildNumber: '',
        backendAPIKey: '',
        webIntegrityBearerEnabled: true,
    },
}))

vi.mock('../offscreen', () => ({
    ensureOffscreenDocument: ensureOffscreenDocumentMock,
}))

vi.mock('../dapp', () => ({
    installDappPageRequestRoute: installDappPageRequestRouteMock,
    installDappHostResponseRoute: vi.fn(),
}))

vi.mock('../connections', () => ({
    CONNECTIONS_HEARTBEAT_ALARM: 'pera-connections-heartbeat',
    installConnectionsApprovalRouter: installConnectionsApprovalRouterMock,
    installConnectionsHeartbeat: installConnectionsHeartbeatMock,
}))

// The mint loop has its own suite; here it only has to be routable. Left real, it reads the network
// list from the config mock above at module scope and fails the import.
vi.mock('../integrity', () => ({
    INTEGRITY_RENEW_ALARM: 'pera-integrity-renew',
    ensureIntegrityToken: vi.fn().mockResolvedValue(undefined),
    handleIntegrityAlarm: handleIntegrityAlarmMock,
    installIntegrityRenewal: vi.fn(),
    installIntegrityControlRoute: vi.fn(),
}))

// Enrolment has its own suite; here its deadline alarm only has to be routable.
vi.mock('../integrity-enrol', () => ({
    INTEGRITY_ENROL_DEADLINE_ALARM: 'pera-integrity-enrol-deadline',
    handleEnrolDeadlineAlarm: handleEnrolDeadlineAlarmMock,
    installIntegrityEnrolment: vi.fn(),
}))

type AlarmListener = (alarm: chrome.alarms.Alarm) => void

describe('background/index onAlarm routing', () => {
    let onAlarmListener: AlarmListener

    beforeEach(async () => {
        vi.resetModules()
        handleAutoLockAlarmMock.mockClear()
        ensureOffscreenDocumentMock.mockClear()
        handleIntegrityAlarmMock.mockClear()
        handleEnrolDeadlineAlarmMock.mockClear()
        installLockStateHostMock.mockClear()
        Object.values(loggerMock).forEach(fn => fn.mockClear())

        globalThis.chrome = {
            runtime: {
                id: 'ext-id',
                getURL: (path: string) => `chrome-extension://ext-id/${path}`,
                onInstalled: { addListener: vi.fn() },
                onStartup: { addListener: vi.fn() },
                onMessage: { addListener: vi.fn() },
                sendMessage: vi.fn(),
            },
            alarms: {
                onAlarm: {
                    addListener: vi.fn((listener: AlarmListener) => {
                        onAlarmListener = listener
                    }),
                },
                create: vi.fn(),
            },
            storage: { local: {} },
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any

        await import('../index')
    })

    it("relays the vault's lock state to the offscreen host from the worker's top level", () => {
        expect(installLockStateHostMock).toHaveBeenCalledWith({
            isUnlocked: isSessionUnlockedMock,
            onLockStateChanged: onLockStateChangedMock,
        })
    })

    it('gives the page request route the providers the build ships', () => {
        expect(installDappPageRequestRouteMock).toHaveBeenCalledWith({
            providerIds: ['pera', 'solana'],
        })
    })

    it('still routes a non-heartbeat alarm to handleAutoLockAlarm', () => {
        const alarm = { name: 'pera-auto-lock' } as chrome.alarms.Alarm
        onAlarmListener(alarm)

        expect(handleAutoLockAlarmMock).toHaveBeenCalledWith(alarm)
    })

    it('routes the integrity renew alarm to the mint loop, not handleAutoLockAlarm', () => {
        const alarm = { name: 'pera-integrity-renew' } as chrome.alarms.Alarm
        onAlarmListener(alarm)

        expect(handleIntegrityAlarmMock).toHaveBeenCalledWith(alarm)
        expect(handleAutoLockAlarmMock).not.toHaveBeenCalled()
    })

    it('routes the enrolment deadline alarm to enrolment, not handleAutoLockAlarm', () => {
        const alarm = {
            name: 'pera-integrity-enrol-deadline',
        } as chrome.alarms.Alarm
        onAlarmListener(alarm)

        expect(handleEnrolDeadlineAlarmMock).toHaveBeenCalledWith(alarm)
        expect(handleAutoLockAlarmMock).not.toHaveBeenCalled()
    })

    it('does not forward the heartbeat alarm to handleAutoLockAlarm', () => {
        const alarm = {
            name: 'pera-connections-heartbeat',
        } as chrome.alarms.Alarm
        onAlarmListener(alarm)

        expect(handleAutoLockAlarmMock).not.toHaveBeenCalled()
        expect(ensureOffscreenDocumentMock).toHaveBeenCalled()
    })

    // A rejected ensureOffscreenDocument()/sendMessage() in the heartbeat
    // path must not surface as an unhandled promise rejection — this is a
    // background sweep with nobody awaiting its result, not a dApp request
    // that needs an answer.
    it('does not leave an unhandled rejection when ensureOffscreenDocument fails on a heartbeat tick', async () => {
        const boom = new Error('offscreen creation failed')
        ensureOffscreenDocumentMock.mockRejectedValueOnce(boom)
        const alarm = {
            name: 'pera-connections-heartbeat',
        } as chrome.alarms.Alarm

        expect(() => onAlarmListener(alarm)).not.toThrow()

        await vi.waitFor(() => {
            expect(loggerMock.error).toHaveBeenCalledWith(
                expect.stringContaining('connections heartbeat'),
                { error: boom },
            )
        })
    })

    it('logs the resolved config under keys the logger does not redact', () => {
        const context = {
            appEnvironment: 'development',
            build: '(local)',
            integrityHeaderEnabled: true,
        }

        expect(loggerMock.info).toHaveBeenCalledWith(
            '[pera] service worker config',
            context,
        )
        expect(redactSensitiveContext(context)).toEqual(context)
    })
})
