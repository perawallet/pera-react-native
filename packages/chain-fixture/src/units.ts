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

// Shared's helpers would be a runtime import most feature folders can't take.
export const toDisplayUnits = (baseUnits: Decimal, decimals: number): Decimal =>
    // oxlint-disable-next-line pera/no-manual-unit-conversion
    baseUnits.dividedBy(new Decimal(10).pow(decimals))
