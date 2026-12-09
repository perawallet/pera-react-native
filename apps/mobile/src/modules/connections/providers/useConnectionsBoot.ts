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

import { useEffect, useRef } from 'react'
import {
    bootConnections,
    setActiveConnectionRegistry,
    type ConnectionRegistry,
} from '@perawallet/wallet-core-connections'
import { useNeedsMigration } from '@perawallet/wallet-core-migrate'
import { whenAppUnlocked } from '@perawallet/wallet-core-security'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
// lanekeep-ignore-next-line pera/no-wc-imports-in-connections-module reason: the legacy v1 import is a boot step of the composition root, not a protocol decision
import { importLegacyConnections } from '@perawallet/wallet-core-walletconnect'
import { getKeystore, getProvider } from '@perawallet/wallet-extension-provider'
import { retainConnectionsRuntime } from './connectionsRuntime'

// The importer and `migrateWalletConnect` both dedupe against a `store.list()`
// snapshot, so the migration gate is what keeps them from running concurrently.
export const useConnectionsBoot = (registry: ConnectionRegistry): void => {
    // The duress wipe runs above this provider and cannot reach the context
    // (see `activeRegistry`). An effect, so StrictMode's mount/unmount/mount
    // pairs the clear with a set.
    useEffect(() => {
        setActiveConnectionRegistry(registry, getProvider().connections.store)
        const release = retainConnectionsRuntime('registry')
        return () => {
            if (release()) setActiveConnectionRegistry(null)
        }
    }, [registry])

    const { isChecking, needsMigration } = useNeedsMigration()
    const bootStartedRef = useRef(false)
    const hydrateTeardownRef = useRef<Nullable<() => void>>(null)

    useEffect(() => {
        if (bootStartedRef.current) return
        if (isChecking || needsMigration) return
        bootStartedRef.current = true

        let cancelled = false
        const releaseBoot = retainConnectionsRuntime('boot')

        void bootConnections({
            registry,
            store: getProvider().connections.store,
            keystoreReady: getKeystore().ready,
            beforeAccountCleanup: whenAppUnlocked,
            importLegacy: () =>
                importLegacyConnections({
                    storage: getProvider().keyValueStorage,
                    store: getProvider().connections.store,
                }),
            isCancelled: () => cancelled,
        }).then(
            teardown => {
                // Cleanup may have run between hydration and this settling.
                if (cancelled) {
                    teardown()
                    return
                }
                hydrateTeardownRef.current = teardown
            },
            (error: unknown) => {
                logger.error('Connections registry boot failed', { error })
            },
        )

        return () => {
            cancelled = true
            hydrateTeardownRef.current?.()
            hydrateTeardownRef.current = null
            // A full data wipe reopens the migration gate while this stays
            // mounted; tearing down and resetting the guard lets the next
            // pass boot this same registry instance again.
            if (releaseBoot()) {
                void registry.teardown().catch((error: unknown) => {
                    logger.error('Connections registry teardown failed', {
                        error,
                    })
                })
            }
            bootStartedRef.current = false
        }
    }, [isChecking, needsMigration, registry])
}
