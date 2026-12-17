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

import { AlgorandPermission } from '../models'

export const PERA_CLIENT_META = {
    name: 'Pera Wallet',
    description: 'Simply the best Algorand wallet',
    url: 'https://perawallet.app',
    icons: [
        'https://perawallet.app/static/images/favicon/android-icon-192x192.png',
    ],
}

export const ALL_PERMISSIONS = Object.values(AlgorandPermission)

/**
 * Budget for a bridge socket to (re)open before a delivery is treated as failed;
 * iOS suspends the socket while backgrounded and the registry recreates it on return.
 */
export const WC_DELIVERY_TIMEOUT_MS = 8000

/**
 * dApps time out their side of the v1 handshake much sooner, so a request that
 * sat through an outage must expire rather than pop a sheet whose approval
 * would be queued into a dead socket.
 */
export const SESSION_REQUEST_TTL_MS = 5 * 60 * 1000

export {
    MAX_DATA_SIGN_REQUESTS,
    MAX_TRANSACTION_SIGN_REQUESTS,
} from '@perawallet/wallet-core-signing'
