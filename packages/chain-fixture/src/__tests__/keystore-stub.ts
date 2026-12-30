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

// Stands in for the native keystore, which the backup and migrate packages
// reach through passkeys and which has no build outside a device.
export const readMasterKey = async (): Promise<Uint8Array> => new Uint8Array(32)

export const storage = {
    get: (): undefined => undefined,
    set: (): void => {},
    getString: (): undefined => undefined,
}
