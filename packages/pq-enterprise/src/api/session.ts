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

import {
    withPqeSession as withSession,
    type PqePasskey,
    type PqeSession,
    type PqeSessionContext,
} from '@perawallet/wallet-extension-pq-enterprise'
import type { Optional } from '@perawallet/wallet-core-shared'
import type { PqeConnection } from '../models'
import { openPasskey } from '../passkey/sealedKey'
import { usePqeStore } from '../store/store'

// ponytail: one opened passkey cached for the process; a second workspace would need a map keyed by credential.
let openedKey: Optional<{ credentialId: string; passkey: PqePasskey }>

const passkeyFor = async (connection: PqeConnection): Promise<PqePasskey> => {
    if (openedKey?.credentialId !== connection.credentialId) {
        openedKey = {
            credentialId: connection.credentialId,
            passkey: await openPasskey(connection.passkey),
        }
    }
    return openedKey.passkey
}

export const rememberOpenedKey = (
    credentialId: string,
    passkey: PqePasskey,
): void => {
    openedKey = { credentialId, passkey }
}

export const forgetOpenedKey = (): void => {
    openedKey = undefined
}

const sessionStore = {
    get: () => usePqeStore.getState().session ?? undefined,
    set: (session: PqeSession) => usePqeStore.getState().setSession(session),
}

/** Runs `call` against the connected workspace with a live session. */
export const withPqeSession = async <T>(
    call: (context: PqeSessionContext) => Promise<T>,
): Promise<T> => {
    const connection = usePqeStore.getState().connection
    if (!connection) throw new Error('No PQ Enterprise workspace is connected')
    const passkey = await passkeyFor(connection)
    return withSession(
        {
            apiUrl: connection.apiUrl,
            origin: connection.origin,
            credentialId: connection.credentialId,
            passkey,
        },
        sessionStore,
        call,
    )
}
