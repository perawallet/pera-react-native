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
 * A bearer JWT's `exp` claim, in epoch ms; null when the token has none or
 * cannot be read. The claim is read, never trusted: it only names a token, so
 * whatever acts on a refusal acts on that token and no newer one.
 */
export const readBearerExpiry = (bearer: string): number | null => {
    try {
        const payload = bearer.split('.')[1]
        if (!payload) return null
        const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'))
        const exp = (JSON.parse(json) as { exp?: unknown }).exp
        return typeof exp === 'number' ? exp * 1000 : null
    } catch {
        return null
    }
}
