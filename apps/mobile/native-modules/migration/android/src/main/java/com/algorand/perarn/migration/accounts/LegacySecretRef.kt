/*
 * Copyright 2022-2026 Pera Wallet, LDA
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License
 */
package com.algorand.perarn.migration.accounts

/** One Pera 6 secret, named the way `LegacySecretRef` is in `extensions/platform`. */
internal sealed interface LegacySecretRef {
    data class AccountKey(val address: String) : LegacySecretRef

    data class HdWallet(val walletId: String) : LegacySecretRef

    data class HdAddressKey(val walletId: String, val address: String) : LegacySecretRef
}
