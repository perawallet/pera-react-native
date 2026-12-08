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

// The router's pattern and range for `slippage`; a refusal arrives as a 422 with no code.
const ROUTER_SLIPPAGE_PATTERN = /^(?:0|[1-9]\d?)(?:\.\d{1,2})?$/
const MIN_ROUTER_SLIPPAGE = 0.01
const MAX_ROUTER_SLIPPAGE = 99.99

/** `slippage` in percent, as the router accepts it: at most two decimals, 0.01 to 99.99. */
export const isRouterSlippage = (slippage: string): boolean => {
    if (!ROUTER_SLIPPAGE_PATTERN.test(slippage)) return false
    const value = Number(slippage)
    return value >= MIN_ROUTER_SLIPPAGE && value <= MAX_ROUTER_SLIPPAGE
}
