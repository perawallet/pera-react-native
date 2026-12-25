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

// qrcode ships no types and the app has no @types/qrcode; this covers the one
// call the watch module makes. Delete it if @types/qrcode is ever added.
declare module 'qrcode' {
    export type QRCode = {
        modules: {
            size: number
            /** One byte per module, row-major; 1 is dark. */
            data: Uint8Array
        }
    }

    export function create(
        text: string,
        options?: { errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H' },
    ): QRCode

    const qrcode: { create: typeof create }
    export default qrcode
}
