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

import { create } from 'qrcode'
import { bytesToHex } from '@noble/hashes/utils.js'

export type WatchQrMatrix = {
    /** Modules per side, quiet zone excluded. */
    size: number
    /** Row-major bits, most significant first, 1 = dark, zero-padded to a byte; hex. */
    modules: string
}

// The watch draws the code from this rather than receiving an image: file
// transfers can be lost (and never arrive in the simulator), the state cannot.
// Level M matches the phone's own QR renderer.
export const qrMatrixOf = (payload: string): WatchQrMatrix => {
    const { size, data } = create(payload, {
        errorCorrectionLevel: 'M',
    }).modules
    const packed = new Uint8Array(Math.ceil((size * size) / 8))
    data.forEach((module, index) => {
        if (module) packed[index >> 3] |= 0x80 >> (index & 7)
    })
    return { size, modules: bytesToHex(packed) }
}
