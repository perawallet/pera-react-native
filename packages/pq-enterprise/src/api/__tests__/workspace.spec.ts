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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as pqe from '@perawallet/wallet-extension-pq-enterprise'
import { ensureWallets } from '../workspace'

vi.mock('@perawallet/wallet-extension-pq-enterprise', () => ({
    createWallet: vi.fn(),
    fetchMe: vi.fn(),
    fetchNetworks: vi.fn(),
    fetchVaults: vi.fn(),
    fetchWallets: vi.fn(),
    setRoles: vi.fn(),
}))

const context = {} as pqe.PqeSessionContext
const wallet = (id: string, network: string) =>
    ({ id, network, address: id.toUpperCase() }) as pqe.PqeWallet

describe('ensureWallets', () => {
    beforeEach(() => {
        vi.mocked(pqe.fetchVaults).mockResolvedValue([{ id: 'vlt_1' }] as never)
        vi.mocked(pqe.fetchNetworks).mockResolvedValue([
            { id: 'algorand-testnet', modes: [{ mode: 'pq' }] },
        ] as never)
        vi.mocked(pqe.createWallet).mockResolvedValue(
            wallet('wal_new', 'algorand-testnet'),
        )
    })

    it('returns the wallets already on the network without making one', async () => {
        vi.mocked(pqe.fetchWallets).mockResolvedValue([
            wallet('wal_1', 'algorand-testnet'),
            wallet('wal_2', 'algorand-localnet'),
        ])

        const wallets = await ensureWallets(context, 'algorand-testnet')

        expect(wallets.map(item => item.id)).toEqual(['wal_1'])
        expect(pqe.createWallet).not.toHaveBeenCalled()
    })

    it('makes a Falcon wallet in the first vault when the network has none', async () => {
        vi.mocked(pqe.fetchWallets).mockResolvedValue([
            wallet('wal_2', 'algorand-localnet'),
        ])

        const wallets = await ensureWallets(context, 'algorand-testnet')

        expect(wallets.map(item => item.id)).toEqual(['wal_new'])
        expect(pqe.createWallet).toHaveBeenCalledWith(context, {
            vaultId: 'vlt_1',
            network: 'algorand-testnet',
            mode: 'pq',
            acceptPreview: true,
        })
    })

    it('refuses a network the host offers no Falcon wallets on', async () => {
        vi.mocked(pqe.fetchWallets).mockResolvedValue([])

        await expect(
            ensureWallets(context, 'algorand-mainnet'),
        ).rejects.toThrow('no Falcon wallets on algorand-mainnet')
    })
})
