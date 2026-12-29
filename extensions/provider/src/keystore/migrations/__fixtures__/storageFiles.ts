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

import { createMMKV } from 'react-native-mmkv'

/** What a mock of the keystore package needs for code that opens its files. */
export const storageFiles = {
    openStorageFile: (id: string) => createMMKV({ id }),
    storageFileChecks: () => new Map<string, string>(),
    forgetStorageFileDamage: () => {},
    discardPreservedStorageFiles: () => {},
}
