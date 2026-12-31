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

import { beforeEach, describe, expect, test } from 'vitest'
import type { NetworkId } from '@perawallet/wallet-core-chain-contract'
import { getKeystoreStore } from '@perawallet/wallet-extension-provider'
import { buildTestAccount, TEST_CUSTODY } from '../../__tests__/accountFactory'
import {
    ALGORAND,
    BASE,
    ETHEREUM,
    EVM_KEY_ADDRESS,
    EVM_KEY_ID,
    EVM_KEY_PUBLIC,
    registerChainFamilies,
} from '../../__tests__/chainFamilies'
import { createAccountQueue, type AccountQueue } from '../accountQueue'
import { createAccountUseCases } from '../createAccountUseCases'
import { createFakeAccountDeps } from './fakeAccountDeps'

const SEED = 'hd-seed'
const OTHER_ADDRESS = `0x${'ab'.repeat(20)}`
const INDEX = { account: 0, keyIndex: 0 }

const recordingQueue = () => {
    const queuedUnder: string[] = []
    const queue: AccountQueue = (key, run) => {
        queuedUnder.push(key)
        return run()
    }
    return { queue, queuedUnder }
}

const watchAccount = (address: string) =>
    buildTestAccount(
        TEST_CUSTODY.watch,
        { [ETHEREUM]: { address } },
        { id: 'watch' },
    )

const keyAccount = () =>
    buildTestAccount(
        TEST_CUSTODY.local,
        { [ETHEREUM]: { address: EVM_KEY_ADDRESS, keyPairId: EVM_KEY_ID } },
        { id: 'key' },
    )

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

describe('createAccountUseCases', () => {
    beforeEach(() => {
        registerChainFamilies()
        getKeystoreStore().state.keys = [
            { id: SEED, type: 'seed', metadata: { scheme: 'bip39' } },
        ] as never
    })

    test('queues chain changes under the account and the wallet scan under the wallet', async () => {
        const { queue, queuedUnder } = recordingQueue()
        const useCases = createAccountUseCases(createFakeAccountDeps(), queue)

        await expect(
            useCases.enableChain('a', ETHEREUM, 'user'),
        ).rejects.toThrow()
        await expect(useCases.disableChains('b', [ETHEREUM])).rejects.toThrow()
        await useCases.discoverChains('c')
        await useCases.discoverWalletAccounts(SEED)

        expect(queuedUnder).toEqual(['a', 'b', 'c', `wallet:${SEED}`])
    })

    test.each([
        [
            'a new private key import',
            (useCases: ReturnType<typeof createAccountUseCases>) =>
                useCases.importAccountFromPrivateKey(
                    ETHEREUM,
                    new Uint8Array(32).fill(1),
                ),
        ],
        [
            'a new watch import',
            (useCases: ReturnType<typeof createAccountUseCases>) =>
                useCases.importWatchAccount(ETHEREUM, OTHER_ADDRESS),
        ],
        [
            'addChainAccount',
            (useCases: ReturnType<typeof createAccountUseCases>) =>
                useCases.addChainAccount(SEED, ETHEREUM, INDEX),
        ],
        [
            'addDelegatedWatchAccounts',
            (useCases: ReturnType<typeof createAccountUseCases>) =>
                useCases.addDelegatedWatchAccounts(
                    EVM_KEY_ADDRESS,
                    [OTHER_ADDRESS],
                    { chainId: ETHEREUM, networkId: 'mainnet' as NetworkId },
                ),
        ],
    ])('queues nothing for %s', async (_name, run) => {
        const { queue, queuedUnder } = recordingQueue()
        const useCases = createAccountUseCases(createFakeAccountDeps(), queue)

        await run(useCases)

        expect(queuedUnder).toEqual([])
    })

    test('queues an import that joins a holder once, under that account', async () => {
        const { queue, queuedUnder } = recordingQueue()
        const keyDeps = createFakeAccountDeps({ accounts: [keyAccount()] })
        keyDeps.keys.publicKeyOf = () => EVM_KEY_PUBLIC
        const keyUseCases = createAccountUseCases(keyDeps, queue)
        keyDeps.attach(keyUseCases)
        const watchDeps = createFakeAccountDeps({
            accounts: [watchAccount(OTHER_ADDRESS)],
        })
        const watchUseCases = createAccountUseCases(watchDeps, queue)
        watchDeps.attach(watchUseCases)

        await keyUseCases.importAccountFromPrivateKey(
            BASE,
            new Uint8Array(32).fill(1),
        )
        await watchUseCases.importWatchAccount(BASE, OTHER_ADDRESS)

        expect(queuedUnder).toEqual(['key', 'watch'])
    })

    test('lets imports and adds through while a probe hangs, and holds that account changes', async () => {
        let answer: () => void = () => {}
        const answered = new Promise<void>(resolve => {
            answer = resolve
        })
        const deps = createFakeAccountDeps({
            accounts: [watchAccount(OTHER_ADDRESS)],
            activityCheckOf: () => async addresses => {
                if (addresses.includes(OTHER_ADDRESS)) await answered
                return new Map()
            },
        })
        const useCases = createAccountUseCases(deps, createAccountQueue())
        const chainsOfWatched = () =>
            Object.keys(
                deps.store().accounts.find(a => a.id === 'watch')!.chains,
            )

        const discovery = useCases.discoverChains('watch')
        const enabled = useCases.enableChain('watch', BASE, 'user')
        const disabled = useCases.disableChains('watch', [ETHEREUM])
        await useCases.addChainAccount(SEED, ALGORAND, INDEX)
        await useCases.importAccountFromPrivateKey(
            ETHEREUM,
            new Uint8Array(32).fill(1),
        )
        await flush()

        expect(deps.store().accounts).toHaveLength(3)
        expect(chainsOfWatched()).toEqual([ETHEREUM])

        answer()
        await Promise.all([discovery, enabled, disabled])
        expect(chainsOfWatched()).toEqual([BASE])
    })
})
