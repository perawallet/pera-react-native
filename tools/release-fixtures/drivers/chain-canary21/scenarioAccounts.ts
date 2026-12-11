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

// Runs inside the release tag. Each scenario goes through the hooks and store
// actions the screens call, so the tag's own code writes every stored byte.

import { createElement, type ReactNode } from 'react'
import { renderHook } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { PeraWalletProvider } from '@perawallet/wallet-extension-provider'
import {
    getKeystoreStore,
    passkeyMainKeyId,
} from '@perawallet/wallet-extension-provider'
import {
    addHardwareChainAccount,
    buildAccount,
    detectImportKind,
    seedOf,
    setSelectedAccountId,
    useAccountsStore,
    useHDImportSession,
    useImportAccount,
    withMultisigParameters,
} from '@perawallet/wallet-core-accounts'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import { ALGORAND_CHAIN_ID } from '@perawallet/wallet-core-chain-algorand'
import { getSelectedScope } from '@perawallet/wallet-core-chain-shared'
import {
    entropyChildIdOf,
    mnemonicWordsToIndices,
    withSecret,
} from '@perawallet/wallet-core-kms'
import { multisigAdapterFor } from '@perawallet/wallet-core-multisig'
import {
    derivePasskeyCredential,
    derivePasskeyMainKey,
    writeNativePasskeyEntry,
} from '@perawallet/wallet-core-passkeys'
import { encodeToBase64 } from '@perawallet/wallet-core-shared'
import { mockAccountFastLookup } from '@perawallet/wallet-core-shared/test-handlers'
import { mockIndexerSearchForAccounts } from '@perawallet/wallet-core-chain-algorand/test-handlers'
import { queryClient } from '../../src/providers/QueryProvider'
import { server } from '../../src/test-utils/msw-server'
import { ACCOUNT_KINDS } from '../contract'
import type { AccountKind, CaptureRequest } from '../contract'

export const captureWrapper = ({ children }: { children: ReactNode }) =>
    createElement(
        PeraWalletProvider,
        null,
        createElement(QueryClientProvider, { client: queryClient }, children),
    )

const PASSKEY_ORIGIN = 'example.com'
const PASSKEY_IDENTITY = 'user@example.com'

const indicesOf = (phrase: string): Uint16Array => {
    const indices = mnemonicWordsToIndices(phrase.split(' '))
    if (indices === null) throw new Error('test phrase has a non-wordlist word')
    return indices
}

const seedOfPhrase = (phrase: string) => {
    const detected = detectImportKind(ALGORAND_CHAIN_ID, phrase)
    if (!detected.success) throw new Error('test phrase has no import kind')
    return detected.seed
}

/** Creates the accounts of `request.kinds`, in `ACCOUNT_KINDS` order. */
export const createScenarioAccounts = async (
    request: CaptureRequest,
): Promise<void> => {
    const scope = getSelectedScope(ALGORAND_CHAIN_ID)
    const { mnemonic, algo25Mnemonic, algorandAddresses } = request.testSeed
    const [address0, address1, address2] = algorandAddresses
    const { result } = renderHook(
        () => ({
            importAccount: useImportAccount(scope),
            session: useHDImportSession(scope),
        }),
        { wrapper: captureWrapper },
    )

    // The discovery walk after an HD import looks each address up; none exists.
    server.use(
        mockAccountFastLookup({
            address: ':any',
            response: { account_exists: false },
        }),
        mockIndexerSearchForAccounts(),
    )

    let hdAccount: WalletAccount | undefined

    for (const kind of ACCOUNT_KINDS.filter(candidate =>
        request.kinds.includes(candidate),
    ) as AccountKind[]) {
        switch (kind) {
            case 'hd': {
                const pending = await result.current.importAccount({
                    mnemonicIndices: indicesOf(mnemonic),
                    seed: seedOfPhrase(mnemonic),
                })
                if (!('kind' in pending) || pending.kind !== 'hd') {
                    throw new Error('an HD phrase did not start an HD import')
                }
                const { walletKeyId } = pending
                const candidates =
                    await result.current.session.discoverImportAccounts({
                        walletKeyId,
                    })
                const [committed] = await result.current.session.commitImport({
                    walletKeyId,
                    selectedAccounts: candidates.accounts,
                })
                hdAccount = committed
                setSelectedAccountId(candidates.accounts[0]?.id ?? null)
                break
            }
            case 'algo25':
                await result.current.importAccount({
                    mnemonicIndices: indicesOf(algo25Mnemonic),
                    seed: seedOfPhrase(algo25Mnemonic),
                })
                break
            case 'watch':
                await useAccountsStore
                    .getState()
                    .importWatchAccount(ALGORAND_CHAIN_ID, address2, 'Watch')
                break
            case 'ledger':
                await addHardwareChainAccount(
                    {
                        manufacturer: 'ledger',
                        deviceId: 'release-fixture-ledger',
                        deviceName: 'Ledger Nano X',
                        accountIndex: 0,
                        transportType: 'ble',
                    },
                    ALGORAND_CHAIN_ID,
                    address1,
                    'Ledger',
                )
                break
            case 'joint': {
                // What the naming screen persists; the backend call it makes writes nothing here.
                const parameters = {
                    version: 1,
                    threshold: 1,
                    addresses: [address0, address1],
                } as const
                const adapter = multisigAdapterFor(scope)
                const chainId = adapter.chainId
                const account = withMultisigParameters(
                    buildAccount({
                        name: 'Joint',
                        custody: { kind: 'multisig' },
                        chainId,
                        chains: {
                            [chainId]: {
                                address: adapter.deriveAddress({
                                    ...parameters,
                                    addresses: [...parameters.addresses],
                                }),
                            },
                        },
                    }),
                    chainId,
                    { ...parameters, addresses: [...parameters.addresses] },
                )
                useAccountsStore
                    .getState()
                    .setAccounts([
                        ...useAccountsStore.getState().accounts,
                        account,
                    ])
                setSelectedAccountId(account.id)
                break
            }
            case 'passkey': {
                if (hdAccount === undefined) {
                    throw new Error('a passkey needs the HD account first')
                }
                const seedKeyId = seedOf(hdAccount)
                if (seedKeyId === undefined) {
                    throw new Error('the HD account has no seed')
                }
                const entropyId = entropyChildIdOf(
                    seedKeyId,
                    getKeystoreStore().state.keys,
                )
                if (entropyId === undefined) {
                    throw new Error('the seed has no entropy child')
                }
                const entropy = await withSecret(
                    entropyId,
                    bytes => new Uint8Array(bytes),
                )
                if (entropy === null) throw new Error('the entropy is missing')
                const mainKey = await derivePasskeyMainKey(entropy)
                const { credentialId, publicKeySpkiDer, privateKey } =
                    await derivePasskeyCredential({
                        mainKey,
                        origin: PASSKEY_ORIGIN,
                        identity: PASSKEY_IDENTITY,
                        counter: 0,
                    })
                await writeNativePasskeyEntry({
                    credentialId,
                    origin: PASSKEY_ORIGIN,
                    userId: encodeToBase64(
                        new TextEncoder().encode(PASSKEY_IDENTITY),
                    ),
                    userName: PASSKEY_IDENTITY,
                    displayName: PASSKEY_IDENTITY,
                    publicKeySpkiDer,
                    privateKey,
                    parentKeyId: passkeyMainKeyId(seedKeyId),
                    counter: 0,
                })
                break
            }
        }
    }
}
