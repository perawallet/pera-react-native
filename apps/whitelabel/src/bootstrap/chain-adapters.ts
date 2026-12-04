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
    getPasskeyAnchorSeedIds,
    rehydrateAccountsStore,
    useAccountsStore,
} from '@perawallet/wallet-core-accounts'
import {
    ALGORAND_CHAIN_ID,
    chainModule as algorandChainModule,
} from '@perawallet/wallet-core-chain-algorand'
import {
    buildChainSetup,
    CHAIN_IDS,
    registerChainSetup,
    type ChainCapabilityOverrides,
    type ChainContext,
    type ChainId,
    type ChainMode,
    type ChainSetup,
    type ChainSetupEntry,
} from '@perawallet/wallet-core-chain-contract'
import {
    selectChainMode,
    selectChainNetworkId,
    selectUsableEndpointOverrides,
    useNetworkStore,
    withEndpointOverrides,
} from '@perawallet/wallet-core-chain-shared'
import {
    chainEndpointsFor,
    config,
    getPeraServicesConfig,
    isPeraScopeRefused,
    peraServicesFor,
    setPeraBackendSwitch,
} from '@perawallet/wallet-core-config'
import { kmsCore } from '@perawallet/wallet-core-kms'
import { rehydrateSigningStore } from '@perawallet/wallet-core-signing'
import {
    chainOverridesKey,
    readCapabilityOverrides,
    remoteConfigDefaultsRegistry,
} from '@perawallet/wallet-core-remote-config'
import { pinnedHostRegistry } from '@perawallet/wallet-extension-platform'
import {
    getProvider,
    setKeystorePasskeyAnchorResolver,
} from '@perawallet/wallet-extension-provider'
import { evmChainModules } from '@perawallet/wallet-core-chain-ethereum'
import { brand } from '../brand'
import { resolveBrandChains } from './brandChains'

const chainContextFor = (entry: ChainSetupEntry): ChainContext => ({
    getScope: () => ({
        chainId: entry.chainId,
        networkId: selectChainNetworkId(
            useNetworkStore.getState(),
            entry.chainId,
        ),
    }),
    getEndpoints: () =>
        withEndpointOverrides(
            entry.endpoints,
            selectUsableEndpointOverrides(
                useNetworkStore.getState(),
                entry.chainId,
            ),
        ),
    getPeraBackend: scope => {
        const services = peraServicesFor(scope)
        return {
            baseUrl:
                services.size === 0
                    ? ''
                    : getPeraServicesConfig(scope).backendUrl,
            services,
            isChainRefused: isPeraScopeRefused(scope),
        }
    },
    timeouts: config.chainRequestTimeouts[entry.chainId],
    kms: kmsCore,
})

const readCapabilityLayers = (): ChainCapabilityOverrides => {
    const state = useNetworkStore.getState()
    const chainMode = Object.fromEntries(
        getProvider()
            .chains.list()
            .map(({ id }) => [id, selectChainMode(state, id)]),
    ) as Partial<Record<ChainId, ChainMode>>
    return { ...readCapabilityOverrides(), chainMode }
}

/**
 * Must run before the platform initializes remote config, which seeds these
 * defaults. The overrides key is declared for every chain, enabled or not, so
 * a kill switch can reach a chain this build doesn't register.
 */
export const declareChainPlatformInputs = (setup: ChainSetup): void => {
    remoteConfigDefaultsRegistry.declare(
        Object.fromEntries(CHAIN_IDS.map(id => [chainOverridesKey(id), ''])),
    )
    for (const { enabled, module } of setup) {
        if (!enabled) continue
        if (module.remoteConfigDefaults) {
            remoteConfigDefaultsRegistry.declare(module.remoteConfigDefaults)
        }
        if (module.pinnedHosts) {
            pinnedHostRegistry.declare(module.pinnedHosts())
        }
    }
}

// The app picks which chains ship: generic packages only define the adapter
// registries and never import a chain package. The brand narrows the build's
// chains; it can't add one the build left out.
export const registerChainAdapters = (): void => {
    const { chains } = getProvider()
    chains.setCapabilityOverrides(readCapabilityLayers)
    setPeraBackendSwitch(chainId => chains.isSwitchedOff(chainId))
    const setup = buildChainSetup(
        {
            ...config.chains,
            enabled: resolveBrandChains(brand.chains, config.chains.enabled),
        },
        {
            algorand: algorandChainModule,
            ...evmChainModules,
        },
        chainEndpointsFor,
    )
    registerChainSetup(setup, chains, chainContextFor)
    declareChainPlatformInputs(setup)
    // Its migration decodes persisted accounts through the adapters just registered.
    const accountsHydration = rehydrateAccountsStore()
    setKeystorePasskeyAnchorResolver(async keys => {
        await accountsHydration
        // A failed hydration leaves the store empty, which must not read as
        // "no account uses a seed".
        if (!useAccountsStore.persist.hasHydrated()) {
            throw new Error('Accounts store did not hydrate')
        }
        return getPasskeyAnchorSeedIds(keys)
    })
    // Sign requests persisted before requests named their chain were all
    // Algorand ones.
    void rehydrateSigningStore({ unstampedRequestChainId: ALGORAND_CHAIN_ID })
}
