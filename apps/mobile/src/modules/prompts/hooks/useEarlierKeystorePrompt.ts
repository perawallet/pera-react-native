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

import { useEffect, useState } from 'react'
import { useHasAccounts } from '@perawallet/wallet-core-accounts'
import { logger } from '@perawallet/wallet-core-shared'
import { isEarlierKeystoreReadable } from '@perawallet/wallet-extension-provider'
import { readPendingWipe } from '@hooks/useDeleteAllData'

type UseEarlierKeystorePromptResult = {
    isDue: boolean
}

export const useEarlierKeystorePrompt = (): UseEarlierKeystorePromptResult => {
    const hasAccounts = useHasAccounts()
    const [isDue, setIsDue] = useState(false)

    // A wipe removes the accounts but not this hook, and leaves nothing to go
    // back to, so the answer from before it must not survive it.
    useEffect(() => {
        if (readPendingWipe() !== null) return
        let isCurrent = true
        isEarlierKeystoreReadable().then(
            isReadable => {
                if (isCurrent) setIsDue(isReadable)
            },
            error =>
                logger.error('Could not check the earlier keystore', { error }),
        )
        return () => {
            isCurrent = false
            setIsDue(false)
        }
    }, [hasAccounts])

    return { isDue }
}
