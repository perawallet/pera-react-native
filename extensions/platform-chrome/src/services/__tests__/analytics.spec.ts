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
import { createChromeFake, type ChromeFake } from '../../test-utils'

const configMock = vi.hoisted(() => ({
    config: { firebaseMeasurementId: '', gaMeasurementApiSecret: '' },
}))
vi.mock('@perawallet/wallet-core-config', () => configMock)

const fetchMock = vi.hoisted(() => vi.fn())
vi.stubGlobal('fetch', fetchMock)

import {
    ANALYTICS_CLIENT_ID_STORAGE_KEY,
    ANALYTICS_SESSION_STORAGE_KEY,
    ChromeAnalyticsService,
} from '../analytics'

const SESSION_TIMEOUT_MS = 30 * 60 * 1000

type SentBody = {
    client_id: string
    events: { name: string; params: Record<string, unknown> }[]
}

const sentBodies = (): SentBody[] =>
    fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body))

describe('ChromeAnalyticsService', () => {
    let fake: ChromeFake

    // Every storage step is a promise, so let them all settle.
    const settle = () => vi.advanceTimersByTimeAsync(0)

    beforeEach(() => {
        vi.useFakeTimers()
        fake = createChromeFake()
        vi.stubGlobal('chrome', fake.chrome)
        fetchMock.mockReset().mockResolvedValue({ ok: true })
        configMock.config.firebaseMeasurementId = 'G-TEST123'
        configMock.config.gaMeasurementApiSecret = 'test-secret'
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    const enabledService = () => {
        const service = new ChromeAnalyticsService()
        service.setCollectionEnabled(true)
        return service
    }

    it('sends nothing and stores no id until consent turns it on', async () => {
        const service = new ChromeAnalyticsService()
        service.logEvent('test_event')
        service.setCollectionEnabled(false)
        service.logEvent('test_event')
        await settle()

        expect(fetchMock).not.toHaveBeenCalled()
        expect(fake.data.size).toBe(0)
        expect(fake.sessionData.size).toBe(0)
    })

    it('does not send when the measurement id or secret is unset', async () => {
        configMock.config.gaMeasurementApiSecret = ''
        enabledService().logEvent('test_event')
        await settle()

        expect(fetchMock).not.toHaveBeenCalled()
    })

    it('sends the event with the session GA4 needs for its reports', async () => {
        enabledService().logEvent('test_event', { foo: 'bar' })
        await settle()

        const [url] = fetchMock.mock.calls[0]!
        expect(url).toContain('measurement_id=G-TEST123')
        expect(url).toContain('api_secret=test-secret')
        expect(sentBodies()).toEqual([
            {
                client_id: fake.data.get(ANALYTICS_CLIENT_ID_STORAGE_KEY),
                events: [
                    {
                        name: 'test_event',
                        params: {
                            foo: 'bar',
                            session_id: expect.stringMatching(/^\d+$/),
                            engagement_time_msec: 100,
                        },
                    },
                ],
            },
        ])
    })

    it('uses an id of its own, not the device installation id', async () => {
        fake.data.set('device:installation-id', 'device-123')
        enabledService().logEvent('test_event')
        await settle()

        expect(sentBodies()[0]!.client_id).not.toBe('device-123')
    })

    it('keeps one id and one session across events and pages', async () => {
        const first = enabledService()
        first.logEvent('one')
        first.logEvent('two')
        await settle()
        enabledService().logEvent('three')
        await settle()

        const bodies = sentBodies()
        expect(new Set(bodies.map(body => body.client_id)).size).toBe(1)
        expect(
            new Set(bodies.map(body => body.events[0]!.params.session_id)).size,
        ).toBe(1)
    })

    it('starts a new session after half an hour without an event', async () => {
        const service = enabledService()
        service.logEvent('one')
        await settle()
        await vi.advanceTimersByTimeAsync(SESSION_TIMEOUT_MS + 1000)
        service.logEvent('two')
        await settle()

        const [one, two] = sentBodies()
        expect(two!.client_id).toBe(one!.client_id)
        expect(two!.events[0]!.params.session_id).not.toBe(
            one!.events[0]!.params.session_id,
        )
    })

    it('forgets the id and session when consent is withdrawn', async () => {
        const service = enabledService()
        service.logEvent('one')
        await settle()
        service.setCollectionEnabled(false)
        await settle()

        expect(fake.data.has(ANALYTICS_CLIENT_ID_STORAGE_KEY)).toBe(false)
        expect(fake.sessionData.has(ANALYTICS_SESSION_STORAGE_KEY)).toBe(false)

        service.setCollectionEnabled(true)
        service.logEvent('two')
        await settle()

        const [one, two] = sentBodies()
        expect(two!.client_id).not.toBe(one!.client_id)
    })

    it('does not send an event that was waiting when consent was withdrawn', async () => {
        const service = enabledService()
        service.logEvent('test_event')
        service.setCollectionEnabled(false)
        await settle()

        expect(fetchMock).not.toHaveBeenCalled()
        expect(fake.data.size).toBe(0)
    })

    it('stops in every open page once one of them withdraws consent', async () => {
        const popup = enabledService()
        const tab = enabledService()
        await settle()
        popup.setCollectionEnabled(false)
        await settle()
        tab.logEvent('test_event')
        await settle()

        expect(fetchMock).not.toHaveBeenCalled()
        expect(fake.data.size).toBe(0)
    })

    it('finishes a removal that an earlier page never completed', async () => {
        enabledService().logEvent('one')
        await settle()
        new ChromeAnalyticsService().setCollectionEnabled(false)
        await settle()

        expect(fake.data.has(ANALYTICS_CLIENT_ID_STORAGE_KEY)).toBe(false)
        expect(fake.sessionData.has(ANALYTICS_SESSION_STORAGE_KEY)).toBe(false)
    })

    it('removes the session even when removing the id fails', async () => {
        const service = enabledService()
        service.logEvent('one')
        await settle()
        vi.spyOn(fake.chrome.storage.local, 'remove').mockRejectedValueOnce(
            new Error('quota') as never,
        )
        service.setCollectionEnabled(false)
        await settle()

        expect(fake.sessionData.has(ANALYTICS_SESSION_STORAGE_KEY)).toBe(false)
    })

    it('never pairs a new id with a session left from the old one', async () => {
        fake.sessionData.set(ANALYTICS_SESSION_STORAGE_KEY, {
            id: '1',
            clientId: 'the-old-id',
            lastEventAt: Date.now(),
        })
        enabledService().logEvent('one')
        await settle()

        expect(sentBodies()[0]!.events[0]!.params.session_id).not.toBe('1')
    })

    it('reports a screen under the name a web stream accepts', async () => {
        enabledService().logEvent('screen_view', { screen_name: 'Swap' })
        await settle()

        expect(sentBodies()[0]!.events[0]).toMatchObject({
            name: 'page_view',
            params: { screen_name: 'Swap' },
        })
    })

    it('bounds the send by a 10 s deadline', async () => {
        const signal = new AbortController().signal
        const timeout = vi
            .spyOn(AbortSignal, 'timeout')
            .mockReturnValueOnce(signal)

        enabledService().logEvent('test_event')
        await settle()

        expect(timeout).toHaveBeenCalledWith(10_000)
        expect(fetchMock.mock.calls[0]![1]).toMatchObject({
            signal,
            keepalive: true,
        })
        timeout.mockRestore()
    })

    it('survives a failed send and a failed storage write', async () => {
        fetchMock.mockRejectedValueOnce(new Error('network down'))
        const service = enabledService()
        service.logEvent('one')
        await settle()

        vi.spyOn(fake.chrome.storage.session, 'set').mockRejectedValueOnce(
            new Error('quota') as never,
        )
        service.logEvent('two')
        await settle()
        service.logEvent('three')
        await settle()

        expect(sentBodies().at(-1)!.events[0]!.name).toBe('three')
    })
})
