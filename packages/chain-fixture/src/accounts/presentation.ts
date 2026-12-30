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

import type { AccountPresentationChainAdapter } from '@perawallet/wallet-core-accounts'
import { i18nKey } from '@perawallet/wallet-core-chain-contract'
import { FIXTURE_CHAIN_ID } from '../chain'
import type { Complete } from '../complete'

const PREFIX = 'fx-'
const KINDS = ['local', 'hardware', 'multisig', 'watch']

const copy = (suffix: string) => i18nKey(`fixturehex.${suffix}`)

export const fixtureAccountPresentationAdapter: Complete<AccountPresentationChainAdapter> =
    {
        chainId: FIXTURE_CHAIN_ID,
        describe: kindId => {
            const kind = kindId.slice(PREFIX.length)
            if (!kindId.startsWith(PREFIX) || !KINDS.includes(kind)) {
                return undefined
            }

            return {
                labelKey: copy(kind),
                infoTitleKey: copy(`${kind}.title`),
                infoBodyKey: copy(`${kind}.body`),
                glyph: `fx/${kind}`,
            }
        },
        transitionLabel: (from, to) => ({
            labelKey: copy(`transition.${from}`),
            signerKey: copy(`transition.${to}`),
            descriptionKey: copy('transition.body'),
        }),
        keyKindOptions: seed =>
            seed === 'bip39'
                ? {
                      recover: [
                          {
                              id: 'fixture-recover',
                              titleKey: copy('recover'),
                              descriptionKey: copy('recover.body'),
                              icon: 'wallet',
                              wordCount: 12,
                              isSuggested: true,
                              order: 0,
                          },
                      ],
                      create: {
                          id: 'fixture-create',
                          titleKey: copy('create'),
                          descriptionKey: copy('create.body'),
                          icon: 'wallet',
                          isFeatured: false,
                      },
                  }
                : undefined,
    }
