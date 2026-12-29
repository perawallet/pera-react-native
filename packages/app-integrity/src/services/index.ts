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

// `registerAppIntegrity` stays package-internal; business logic is exposed via
// hooks (useAppIntegrityRegistration, useAppIntegrityBootstrap).
export type { RegisterAppIntegrityResult } from './registerAppIntegrity'
export {
    getValidIntegrityToken,
    getStoredIntegrityToken,
} from './getValidIntegrityToken'
export { removeSavedIntegrityTokens } from './savedIntegrityToken'
export {
    buildIntegrityHeadersWhenReady,
    canCallIntegrityGuardedRoute,
    hasIntegrityRegistrationFailed,
    INTEGRITY_BYPASS_HEADER,
    INTEGRITY_TOKEN_HEADER,
} from './integrityHeaders'
