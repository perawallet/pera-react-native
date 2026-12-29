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

/**
 * Asset unit name, preferred-currency id, and onramp ramp-token id all collapse
 * to this one value.
 */
export const ALGO_ASSET_NAME = 'ALGO'

/** ALGO's decimals: 1 ALGO = 10^6 microAlgos. A chain invariant, not asset metadata. */
export const ALGO_DECIMALS = 6

/** Key-value key holding the ids of seeds saved before the user confirmed them. */
export const PROVISIONAL_SEEDS_STORAGE_KEY = 'kms-provisional-seeds'
