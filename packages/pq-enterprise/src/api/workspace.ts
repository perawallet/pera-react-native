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
    createWallet,
    fetchMe,
    fetchNetworks,
    fetchVaults,
    fetchWallets,
    setRoles,
    type PqeSessionContext,
    type PqeWallet,
} from '@perawallet/wallet-extension-pq-enterprise'

/** A native Falcon wallet in the workspace's first vault, on `network`. */
export const createDefaultWallet = async (
    context: PqeSessionContext,
    network: string,
): Promise<PqeWallet> => {
    const offered = (await fetchNetworks(context)).find(
        item => item.id === network,
    )
    if (!offered?.modes.some(entry => entry.mode === 'pq')) {
        throw new Error(
            `This PQ Enterprise host has no Falcon wallets on ${network}`,
        )
    }
    const [vault] = await fetchVaults(context)
    if (!vault) throw new Error('This workspace has no vault')
    return createWallet(context, {
        vaultId: vault.id,
        network,
        mode: 'pq',
        acceptPreview: true,
    })
}

/** Submitting needs the approver role on the vault; a workspace's first admin starts with `admin` alone. */
export const grantSelfApprover = async (
    context: PqeSessionContext,
): Promise<void> => {
    const me = await fetchMe(context)
    if (me.roles.some(grant => grant.role === 'approver')) return
    await setRoles(context, me.id, [...me.roles, { role: 'approver' }])
}

/** The wallets on `network`, with a Falcon wallet made when there are none. */
export const ensureWallets = async (
    context: PqeSessionContext,
    network: string,
): Promise<PqeWallet[]> => {
    const held = (await fetchWallets(context)).filter(
        wallet => wallet.network === network,
    )
    return held.length > 0
        ? held
        : [await createDefaultWallet(context, network)]
}
