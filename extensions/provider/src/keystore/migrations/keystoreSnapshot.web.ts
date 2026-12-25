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

import type { KeychainStorage } from '@algorandfoundation/react-native-keystore'
import {
    readAbsent,
    type ReadResult,
    type TakeSnapshotResult,
} from '@perawallet/wallet-core-shared'

/**
 * Web twin of `./keystoreSnapshot`: keystore-web keeps its material in
 * IndexedDB behind its own engine, and the web preflight registers no
 * revision, so there is nothing to copy, restore or release.
 */

export const KEYSTORE_SNAPSHOT_KEY = 'com.perawallet.wallet/snapshots/keystore'

export type KeystoreSnapshotStores = {
    keystore: KeychainStorage
    notes: KeychainStorage & { trim?: () => void }
}

export type HeldKeys = {
    keyIds: readonly string[]
    isHeld: (id: string) => boolean
}

export const keystoreSnapshotKeys = (_keystore: KeychainStorage): string[] => []

export const takeKeystoreSnapshot = (
    _stores?: Partial<KeystoreSnapshotStores>,
): TakeSnapshotResult => 'empty'

export const ensureKeystoreSnapshot = (
    _stores?: Partial<KeystoreSnapshotStores>,
): boolean => true

export const restoreKeystoreSnapshot = (
    _stores?: Partial<KeystoreSnapshotStores>,
): ReadResult<number> => readAbsent()

export const clearKeystoreSnapshots = (
    _stores?: Partial<Pick<KeystoreSnapshotStores, 'notes'>>,
): void => {}

export const forgetRemovedKeys = (
    _removedIds: readonly string[],
    _held: HeldKeys,
    _stores?: Partial<KeystoreSnapshotStores>,
): boolean => true

export const maintainKeystoreSnapshot = (
    _checks: { isHealthy: boolean },
    _stores?: Partial<KeystoreSnapshotStores>,
): void => {}
