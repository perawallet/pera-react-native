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

import { PqeApiError } from './client'
import { signIn } from './flows'
import type { PqeContext, PqeSession, PqeSessionContext } from './models'

/** Where the host keeps the session between calls. */
export type PqeSessionStore = {
    // oxlint-disable-next-line pera/prefer-nullable-alias -- this extension stays free of Pera packages so it can be handed to the PQ Enterprise team
    get: () => PqeSession | undefined
    set: (session: PqeSession) => void
}

// Session tokens are refreshed a minute early so a call never leaves with one about to lapse.
const EXPIRY_MARGIN_MS = 60_000

const freshToken = async (
    context: PqeContext,
    store: PqeSessionStore,
    force: boolean,
): Promise<string> => {
    const session = store.get()
    if (
        !force &&
        session &&
        session.expiresAt - EXPIRY_MARGIN_MS > Date.now()
    ) {
        return session.token
    }
    const next = await signIn(context)
    store.set(next)
    return next.token
}

/** Runs `call` with a live session, signing in with the passkey when there is none or the custodian refuses the one held. */
export const withPqeSession = async <T>(
    context: PqeContext & { credentialId: string },
    store: PqeSessionStore,
    call: (context: PqeSessionContext) => Promise<T>,
): Promise<T> => {
    const run = async (force: boolean) =>
        call({ ...context, token: await freshToken(context, store, force) })
    try {
        return await run(false)
    } catch (error) {
        if (error instanceof PqeApiError && error.status === 401) {
            return run(true)
        }
        throw error
    }
}
