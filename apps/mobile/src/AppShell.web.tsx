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

import React from 'react'
import './i18n'
import {
    getProvider,
    PeraWalletProvider,
} from '@perawallet/wallet-extension-provider'
import { AppShellContent } from './app-root/AppShellContent'
import { createQueryCachePersister } from './providers/query-cache-persister'

// Platform hydration is complete before this module evaluates (App.web.tsx
// ensures this), so getProvider() is safe to call at module scope here. The
// rest of the post-hydration setup is bootstrap/preReact.web.ts.
//
// A popup can close after a few seconds, so it saves more often than the app.
const persister = createQueryCachePersister(getProvider().keyValueStorage, 1000)

export const AppShell = (): React.JSX.Element => (
    <PeraWalletProvider>
        <AppShellContent persister={persister} />
    </PeraWalletProvider>
)
