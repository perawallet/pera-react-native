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

// The runtime module is imported by path so the stand-in never loads the native one; only the types come from the package.
declare module 'react-native-keychain/lib/module/enums.js' {
    export {
        ACCESSIBLE,
        ACCESS_CONTROL,
        AUTHENTICATION_TYPE,
        BIOMETRY_TYPE,
        SECURITY_LEVEL,
        STORAGE_TYPE,
    } from 'react-native-keychain'
}
