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
import { useKMS } from '@perawallet/wallet-core-kms'
import { logger } from '@perawallet/wallet-core-shared'
import { sweepAbandonedImportSeeds } from '../import-session'
import { requirePasskeyAnchorSeedIds } from '../import-session/provisionalImportSeeds'
import { useAccountsStore } from '../store'

/** Runs {@link sweepAbandonedImportSeeds} once a launch, when enabled. */
export const useAbandonedImportSeedSweep = ({
    isEnabled,
}: {
    isEnabled: boolean
}): void => {
    const { removeKeyAndChildren } = useKMS({
        getPasskeyAnchorSeedIds: requirePasskeyAnchorSeedIds,
    })
    const removeRef = useRef(removeKeyAndChildren)
    removeRef.current = removeKeyAndChildren
    const hasRunRef = useRef(false)

    useEffect(() => {
        if (!isEnabled || hasRunRef.current) return undefined
        const sweep = () => {
            if (hasRunRef.current) return
            hasRunRef.current = true
            sweepAbandonedImportSeeds(seedId =>
                removeRef.current(seedId),
            ).catch(error => {
                logger.warn('Abandoned import seed sweep failed', { error })
            })
        }
        if (!useAccountsStore.persist.hasHydrated()) {
            return useAccountsStore.persist.onFinishHydration(sweep)
        }
        sweep()
        return undefined
    }, [isEnabled])
}
