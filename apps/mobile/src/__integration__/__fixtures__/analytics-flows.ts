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

import { expect } from 'vitest'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import type {
    AnalyticsRecorder,
    RecordedAnalyticsEvent,
} from '@test-utils/analytics-recorder'

/** What each flow logs on every chain, besides its `chain_id`. */
const FLOW_EVENTS = {
    send: { name: 'send_complete', payload: { asset_in_kind: 'native' } },
    sendFailed: {
        name: 'send_fail',
        payload: { reason: expect.any(String) },
    },
    receive: { name: 'receive_open', payload: {} },
    addWatchAccount: {
        name: 'account_add',
        payload: { method: 'watch', is_first: expect.any(String) },
    },
    dappApprove: { name: 'dapp_connect', payload: { result: 'approved' } },
    dappReject: { name: 'dapp_connect', payload: { result: 'rejected' } },
    dappSign: { name: 'dapp_sign', payload: { result: 'approved' } },
    dappDecline: { name: 'dapp_sign', payload: { result: 'rejected' } },
} satisfies Record<string, RecordedAnalyticsEvent>

/**
 * Asserts the flow logged its event once, on `chainId`, with exactly the
 * properties in the table.
 */
export const expectFlowEvents = (
    recorder: AnalyticsRecorder,
    flow: keyof typeof FLOW_EVENTS,
    chainId: ChainId,
): void => {
    const { name, payload } = FLOW_EVENTS[flow]

    expect(recorder.events([name])).toEqual([
        { name, payload: { ...payload, chain_id: chainId } },
    ])
}
