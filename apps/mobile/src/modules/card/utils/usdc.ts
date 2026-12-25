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

import { Decimal } from 'decimal.js'

/** USDC is a USD stablecoin — display amounts to 2 decimals like the design. */
export const USDC_DISPLAY_PRECISION = 2

/** USDC is 6-decimal on every network; used until asset metadata loads. */
export const USDC_FALLBACK_DECIMALS = 6

/** Shown for a figure the screen doesn't have yet. */
export const EMPTY_VALUE = '—'

/** Rounded down, so typing the balance shown never asks for more than is held. */
export const toUsdcBalanceText = (balance: Decimal): string =>
    balance.toFixed(USDC_DISPLAY_PRECISION, Decimal.ROUND_DOWN)

/** Every decimal an amount has, so what is confirmed is what is signed. */
export const toExactAmountText = (amount: Decimal): string =>
    amount.toFixed(Math.max(USDC_DISPLAY_PRECISION, amount.decimalPlaces()))
