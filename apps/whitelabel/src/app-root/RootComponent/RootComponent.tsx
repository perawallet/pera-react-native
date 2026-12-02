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

import { BottomSheetModalProvider } from '@gorhom/bottom-sheet'
import { useNetworkStatusListener } from '@modules/network'
import { AutoLockGuard } from '@modules/security'
import { RootNavigator } from '@navigation/RootNavigator'
import { SigningLifecycle } from '../SigningLifecycle'
import { useRootLifecycle } from './useRootLifecycle'

export const RootComponent = () => {
    useRootLifecycle()
    useNetworkStatusListener()

    return (
        // Outside the sheet provider so an open sheet can't paint over the lock.
        <AutoLockGuard>
            {/* Inside the query layer: sheet contents render at this host, not
                where they're declared, so they only see the contexts above it. */}
            <BottomSheetModalProvider>
                <SigningLifecycle />
                <RootNavigator />
            </BottomSheetModalProvider>
        </AutoLockGuard>
    )
}
