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

import type { Optional } from '@perawallet/wallet-core-shared'
import { keystoreSubtle } from '@perawallet/wallet-extension-provider'
import type { PqeConnection } from '../models'
import { openPasskey } from '../passkey/sealedKey'
import type { PqePasskeyKey } from '../passkey/softwarePasskey'
import { usePqeStore } from '../store/store'
import { PqeApiError } from './client'
import { signIn, type PqeSigningContext } from './flows'

export type PqeSessionContext = PqeSigningContext & {
    token: string
    credentialId: string
    connection: PqeConnection
}

// Session tokens are refreshed a minute early so a call never leaves with one about to lapse.
const EXPIRY_MARGIN_MS = 60_000

// ponytail: one opened key cached for the process; a second workspace would need a map keyed by credential.
let openedKey: Optional<{ credentialId: string; key: PqePasskeyKey }>

const keyFor = async (connection: PqeConnection): Promise<PqePasskeyKey> => {
    if (openedKey?.credentialId !== connection.credentialId) {
        openedKey = {
            credentialId: connection.credentialId,
            key: await openPasskey(connection.passkey),
        }
    }
    return openedKey.key
}

export const rememberOpenedKey = (
    credentialId: string,
    key: PqePasskeyKey,
): void => {
    openedKey = { credentialId, key }
}

export const forgetOpenedKey = (): void => {
    openedKey = undefined
}

const freshToken = async (
    context: PqeSigningContext,
    force: boolean,
): Promise<string> => {
    const { session, setSession } = usePqeStore.getState()
    if (
        !force &&
        session &&
        session.expiresAt - EXPIRY_MARGIN_MS > Date.now()
    ) {
        return session.token
    }
    const next = await signIn(context)
    setSession(next)
    return next.token
}

/** Runs `call` with a live session, signing in with the passkey when there is none or the custodian refuses the one held. */
export const withPqeSession = async <T>(
    call: (context: PqeSessionContext) => Promise<T>,
): Promise<T> => {
    const connection = usePqeStore.getState().connection
    if (!connection) throw new Error('No PQ Enterprise workspace is connected')
    const signing: PqeSigningContext = {
        apiUrl: connection.apiUrl,
        origin: connection.origin,
        subtle: keystoreSubtle,
        key: await keyFor(connection),
    }
    const run = async (force: boolean) =>
        call({
            ...signing,
            connection,
            credentialId: connection.credentialId,
            token: await freshToken(signing, force),
        })
    try {
        return await run(false)
    } catch (error) {
        if (error instanceof PqeApiError && error.status === 401) {
            return run(true)
        }
        throw error
    }
}
