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

import { sendToOffscreenHost } from '../offscreen-host'
import {
    DAPP_HOST_REQUEST_SCOPE,
    isDappAck,
    type DappHostRequestMessage,
} from './dapp-wire'

/** Service-worker side: forward a verified page request to the offscreen handler, retrying while the host boots. */
export const sendDappHostRequest = async (
    message: Omit<DappHostRequestMessage, 'scope'>,
    options: { ensureHost: () => Promise<void>; chromeLike?: typeof chrome },
): Promise<void> => {
    await sendToOffscreenHost({
        ...options,
        message: { scope: DAPP_HOST_REQUEST_SCOPE, ...message },
        isAck: isDappAck,
        description: `dapp request '${message.request.method}'`,
    })
}
