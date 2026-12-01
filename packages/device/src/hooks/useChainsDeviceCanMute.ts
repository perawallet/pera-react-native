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

import { useMemo } from 'react'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { useWalletDeployment } from '@perawallet/wallet-core-chain-shared'
import { useRemoteConfigStore } from '@perawallet/wallet-core-remote-config'
import { getProvider } from '@perawallet/wallet-extension-provider'

import type { DeviceRegistrableAccount } from '../registrations/chain-adapter'
import { deviceMuteChannelOf, isSentInDeviceRegistration } from './endpoints'
import { usePeraScopeRefusalsVersion } from './usePeraScopeRefusalsVersion'

/**
 * Registered chains, in registry order, whose pushes this device can mute on
 * the current deployment and that at least one of `accounts` is registered on.
 * Subscribes through the remote-config store, which holds overrides only (a
 * fetched value is re-read on the next render), and through chain refusals,
 * and keeps its identity until the set changes.
 */
export const useChainsDeviceCanMute = (
    accounts: readonly DeviceRegistrableAccount[],
): ChainId[] => {
    const deployment = useWalletDeployment()
    // Only re-renders: the selector below re-reads refusals on every render.
    usePeraScopeRefusalsVersion()
    const key = useRemoteConfigStore(() =>
        getProvider()
            .chains.list()
            .map(({ id }) => id)
            .filter(
                chainId =>
                    deviceMuteChannelOf(chainId, deployment) !== null &&
                    accounts.some(account =>
                        isSentInDeviceRegistration(
                            account,
                            chainId,
                            deployment,
                        ),
                    ),
            )
            .join(),
    )
    return useMemo(() => (key ? (key.split(',') as ChainId[]) : []), [key])
}
