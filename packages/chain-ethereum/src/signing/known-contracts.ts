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

import { isAddress } from 'viem'
import type { Address } from 'viem'
import type { KnownSpender } from '@perawallet/wallet-core-chain-contract'
import type { Optional } from '@perawallet/wallet-core-shared'
import { areEvmAddressesEqual } from '../accounts/address-codec'

export type KnownEvmContractKind =
    | 'uniswap-universal-router'
    | 'uniswap-permit2'
    | 'wrapped-native'
    | 'aave-v3-pool'
    | 'aave-v3-gateway'
    | 'aave-v3-rewards'
    | 'aave-v3-adapter'
    | 'uniswap-v3-position-manager'
    | 'uniswap-v4-position-manager'
    | 'across-spoke-pool'

/** A Universal Router release. Command 0x10 is Seaport before 2.0 and a V4 swap from 2.0; 2.1 adds a per-hop price to each V4 swap's parameters. */
export type UniversalRouterVersion = '1' | '1.2' | '2.0' | '2.1'

export type KnownEvmContract = {
    /** Checksummed. */
    address: Address
    kind: KnownEvmContractKind
    /** A proper noun: shown as written, never translated. */
    name: string
    /** The project alone ("Uniswap"), where `name` also names the contract; history rows have room only for this. */
    projectName?: string
    /** The project's own domain, for matching the requesting site; absent on wrapped native, which no project owns. */
    projectDomain?: string
    /** The published deployment list this address was taken from. */
    source: string
    /** Set on a Universal Router whose deployment list names its release; without it the router's V4 commands stay unread. */
    universalRouterVersion?: UniversalRouterVersion
}

const UNISWAP_DOMAIN = 'uniswap.org'
const AAVE_DOMAIN = 'aave.com'
const ACROSS_DOMAIN = 'across.to'

const UNISWAP_DEPLOYMENTS =
    'https://developers.uniswap.org/docs/protocols/v3/deployments'
const UNISWAP_V4_DEPLOYMENTS =
    'https://developers.uniswap.org/docs/protocols/v4/deployments'
const ROUTER_DEPLOYMENTS =
    'https://github.com/Uniswap/universal-router/blob/edf19bfde87e6cf5b29046f6ca2f483a4ffd6ae6/deploy-addresses'
const ACROSS_DEPLOYMENTS =
    'https://github.com/across-protocol/contracts/blob/08df779bcedc4a7b867494cb3e6e50ba5c57995c/broadcast/deployed-addresses.json'
const AAVE_ADDRESS_BOOK =
    'https://github.com/bgd-labs/aave-address-book/blob/e8ae93884d30d708fad4f666b52387f7f14f9c1e/src/ts'

// The same CREATE2 address on every chain.
export const PERMIT2_ADDRESS: Address =
    '0x000000000022D473030F116dDEE9F6B43aC78BA3'

const router = (
    address: Address,
    source: string,
    universalRouterVersion?: UniversalRouterVersion,
): KnownEvmContract => ({
    address,
    kind: 'uniswap-universal-router',
    name: 'Uniswap Universal Router',
    projectName: 'Uniswap',
    projectDomain: UNISWAP_DOMAIN,
    source,
    ...(universalRouterVersion && { universalRouterVersion }),
})

// The version is the release the deployment list names the address after.
const routerListed = (
    address: Address,
    file: string,
    universalRouterVersion: UniversalRouterVersion,
): KnownEvmContract =>
    router(
        address,
        `${ROUTER_DEPLOYMENTS}/${file}.json`,
        universalRouterVersion,
    )

const permit2 = (page: string): KnownEvmContract => ({
    address: PERMIT2_ADDRESS,
    kind: 'uniswap-permit2',
    name: 'Permit2',
    projectDomain: UNISWAP_DOMAIN,
    source: `${UNISWAP_DEPLOYMENTS}/${page}`,
})

const wrappedNative = (
    address: Address,
    name: string,
    page: string,
): KnownEvmContract => ({
    address,
    kind: 'wrapped-native',
    name,
    source: `${UNISWAP_DEPLOYMENTS}/${page}`,
})

const aave = (
    address: Address,
    kind: Extract<KnownEvmContractKind, `aave-${string}`>,
    name: string,
    file: string,
): KnownEvmContract => ({
    address,
    kind,
    name,
    projectName: 'Aave',
    projectDomain: AAVE_DOMAIN,
    source: `${AAVE_ADDRESS_BOOK}/${file}.ts`,
})

const aavePool = (
    address: Address,
    file: string,
    name = 'Aave V3 Pool',
): KnownEvmContract => aave(address, 'aave-v3-pool', name, file)

type AaveMarket = {
    gateway?: Address
    rewards?: Address
    debtSwap?: Address
    collateralSwap?: Address
    repayWithCollateral?: Address
    withdrawSwap?: Address
}

// The contracts beside a market's pool that a user signs against, by the
// address book's WETH_GATEWAY, DEFAULT_INCENTIVES_CONTROLLER and adapter names.
const aaveMarket = (file: string, market: AaveMarket): KnownEvmContract[] =>
    (
        [
            [market.gateway, 'aave-v3-gateway', 'Aave V3 Gateway'],
            [market.rewards, 'aave-v3-rewards', 'Aave Rewards'],
            [market.debtSwap, 'aave-v3-adapter', 'Aave Debt Swap'],
            [market.collateralSwap, 'aave-v3-adapter', 'Aave Collateral Swap'],
            [
                market.repayWithCollateral,
                'aave-v3-adapter',
                'Aave Repay With Collateral',
            ],
            [market.withdrawSwap, 'aave-v3-adapter', 'Aave Withdraw And Swap'],
        ] as const
    ).flatMap(([address, kind, name]) =>
        address ? [aave(address, kind, name, file)] : [],
    )

const v3Positions = (address: Address, page: string): KnownEvmContract => ({
    address,
    kind: 'uniswap-v3-position-manager',
    name: 'Uniswap V3 Positions',
    projectName: 'Uniswap',
    projectDomain: UNISWAP_DOMAIN,
    source: `${UNISWAP_DEPLOYMENTS}/${page}`,
})

const v4Positions = (address: Address): KnownEvmContract => ({
    address,
    kind: 'uniswap-v4-position-manager',
    name: 'Uniswap V4 Positions',
    projectName: 'Uniswap',
    projectDomain: UNISWAP_DOMAIN,
    source: UNISWAP_V4_DEPLOYMENTS,
})

const acrossSpokePool = (address: Address): KnownEvmContract => ({
    address,
    kind: 'across-spoke-pool',
    name: 'Across Bridge',
    projectName: 'Across',
    projectDomain: ACROSS_DOMAIN,
    source: ACROSS_DEPLOYMENTS,
})

/**
 * Well-known contracts by EIP-155 chain id, mainnets only. Routers are every
 * version in Uniswap's `deploy-addresses` (V1, V1.2, V2, V2.1.1, V2.1.2 where
 * a chain has them); each entry's `source` is where its address was checked.
 */
export const KNOWN_EVM_CONTRACTS: Readonly<
    Record<number, readonly KnownEvmContract[]>
> = {
    1: [
        routerListed(
            '0xEf1c6E67703c7BD7107eed8303Fbe6EC2554BF6B',
            'mainnet',
            '1',
        ),
        routerListed(
            '0x3fC91A3afd70395Cd496C647d5a6CC9D4B2b7FAD',
            'mainnet',
            '1.2',
        ),
        routerListed(
            '0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af',
            'mainnet',
            '2.0',
        ),
        routerListed(
            '0x4C82D1fBFe28C977cBB58D8C7FF8FCF9F70a2cCA',
            'mainnet',
            '2.1',
        ),
        routerListed(
            '0x23617e59A5925b2A4Bf75d73ff6711cD0b29De85',
            'mainnet',
            '2.1',
        ),
        permit2('v3-ethereum-deployments'),
        wrappedNative(
            '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
            'Wrapped Ether',
            'v3-ethereum-deployments',
        ),
        aavePool(
            '0x87870Bca3F3fD6335C3F4ce8392D69350B4fA4E2',
            'AaveV3Ethereum',
        ),
        ...aaveMarket('AaveV3Ethereum', {
            gateway: '0xd01607c3C5eCABa394D8be377a08590149325722',
            rewards: '0x8164Cc65827dcFe994AB23944CBC90e0aa80bFcb',
            debtSwap: '0xd7852E139a7097E119623de0751AE53a61efb442',
            collateralSwap: '0xADC0A53095A0af87F3aa29FE0715B5c28016364e',
            repayWithCollateral: '0x35bb522b102326ea3F1141661dF4626C87000e3E',
            withdrawSwap: '0x78F8Bd884C3D738B74B420540659c82f392820e0',
        }),
        aavePool(
            '0x4e033931ad43597d96D6bcc25c280717730B58B1',
            'AaveV3EthereumLido',
            'Aave V3 Lido Pool',
        ),
        ...aaveMarket('AaveV3EthereumLido', {
            gateway: '0x3167C452fA3fa1e5C16bB83Bc0fde4519C464299',
            debtSwap: '0xd1B2dec98A95B773C4909B5CD8FB455F467A527f',
            collateralSwap: '0xD0887AA7fEBC8962c622493646195e7c76D94fCE',
            repayWithCollateral: '0x66E1aBdb06e7363a618D65a910c540dfED23754f',
            withdrawSwap: '0x43eDB797834151D041619EEF833Edc784B509dAE',
        }),
        aavePool(
            '0x0AA97c284e98396202b6A04024F5E2c65026F3c0',
            'AaveV3EthereumEtherFi',
            'Aave V3 EtherFi Pool',
        ),
        ...aaveMarket('AaveV3EthereumEtherFi', {
            gateway: '0xf956B38F035dC9067fb827A512D3CF35202AB0Bc',
            debtSwap: '0x40ede12b44d98Fc4E53A2fB027D1BD1846e1690C',
            collateralSwap: '0xB04427eFdd15b0EC233400d2F7f7E4fd0291C285',
            repayWithCollateral: '0x23b282c49C88d9161aae14b5eD777B976A5Ae65D',
            withdrawSwap: '0x850347E0cF64fd342A3404c1c5DA21Aa0A46c5c6',
        }),
        aavePool(
            '0xAe05Cd22df81871bc7cC2a04BeCfb516bFe332C8',
            'AaveV3EthereumHorizon',
            'Aave V3 Horizon Pool',
        ),
        ...aaveMarket('AaveV3EthereumHorizon', {
            rewards: '0x1D5D386a90CEA8AcEa9fa75389e97CF5F1AE21D3',
        }),
        v3Positions(
            '0xC36442b4a4522E871399CD717aBDD847Ab11FE88',
            'v3-ethereum-deployments',
        ),
        v4Positions('0xbD216513d74C8cf14cf4747E6AaA6420FF64ee9e'),
        acrossSpokePool('0x5c7BCd6E7De5423a257D81B442095A1a6ced35C5'),
    ],
    8453: [
        routerListed(
            '0xeC8B0F7Ffe3ae75d7FfAb09429e3675bb63503e4',
            'base',
            '1.2',
        ),
        routerListed(
            '0x3fC91A3afd70395Cd496C647d5a6CC9D4B2b7FAD',
            'base',
            '1.2',
        ),
        routerListed(
            '0x6fF5693b99212Da76ad316178A184AB56D299b43',
            'base',
            '2.0',
        ),
        routerListed(
            '0xFdf682F51FE81Aa4898F0AE2163d8A55c127fbC7',
            'base',
            '2.1',
        ),
        routerListed(
            '0xd6145b2D3F379919E8CdEda7B97e37c4b2Ca9c40',
            'base',
            '2.1',
        ),
        permit2('v3-base-deployments'),
        wrappedNative(
            '0x4200000000000000000000000000000000000006',
            'Wrapped Ether',
            'v3-base-deployments',
        ),
        aavePool('0xA238Dd80C259a72e81d7e4664a9801593F98d1c5', 'AaveV3Base'),
        ...aaveMarket('AaveV3Base', {
            gateway: '0xa0d9C1E9E48Ca30c8d8C3B5D69FF5dc1f6DFfC24',
            rewards: '0xf9cc4F0D883F1a1eb2c253bdb46c254Ca51E1F44',
            debtSwap: '0xb12e82DF057BF16ecFa89D7D089dc7E5C1Dc057B',
            collateralSwap: '0x2E549104c516b8657A7D888494DfbAbD7C70b464',
            repayWithCollateral: '0x63dfa7c09Dc2Ff4030d6B8Dc2ce6262BF898C8A4',
            withdrawSwap: '0x5598BbFA2f4fE8151f45bBA0a3edE1b54B51a0a9',
        }),
        v3Positions(
            '0x03a520b32C04BF3bEEf7BEb72E919cf822Ed34f1',
            'v3-base-deployments',
        ),
        v4Positions('0x7C5f5A4bBd8fD63184577525326123B519429bDc'),
        acrossSpokePool('0x09aea4b2242abC8bb4BB78D537A67a245A7bEC64'),
    ],
    56: [
        routerListed('0x5Dc88340E1c5c6366864Ee415d6034cadd1A9897', 'bsc', '1'),
        routerListed(
            '0xeC8B0F7Ffe3ae75d7FfAb09429e3675bb63503e4',
            'bsc',
            '1.2',
        ),
        routerListed(
            '0x4Dae2f939ACf50408e13d58534Ff8c2776d45265',
            'bsc',
            '1.2',
        ),
        routerListed(
            '0x1906c1d672b88cD1B9aC7593301cA990F94Eae07',
            'bsc',
            '2.0',
        ),
        routerListed(
            '0x8B844f885672f333Bc0042cB669255f93a4C1E6b',
            'bsc',
            '2.1',
        ),
        routerListed(
            '0xDc264714F68d84CF29BC605589405E78bDBE7C9f',
            'bsc',
            '2.1',
        ),
        permit2('v3-bnb-deployments'),
        wrappedNative(
            '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c',
            'Wrapped BNB',
            'v3-bnb-deployments',
        ),
        aavePool('0x6807dc923806fE8Fd134338EABCA509979a7e0cB', 'AaveV3BNB'),
        ...aaveMarket('AaveV3BNB', {
            gateway: '0x0c2C95b24529664fE55D4437D7A31175CFE6c4f7',
            rewards: '0xC206C2764A9dBF27d599613b8F9A63ACd1160ab4',
            debtSwap: '0x5d4D4007A4c6336550DdAa2a7c0d5e7972eebd16',
            collateralSwap: '0x33E0b3fc976DC9C516926BA48CfC0A9E10a2aAA5',
            repayWithCollateral: '0x5598BbFA2f4fE8151f45bBA0a3edE1b54B51a0a9',
            withdrawSwap: '0x5E2d083417D12d4B0824E14Ecd48D26831F4Da7D',
        }),
        v3Positions(
            '0x7b8A01B39D58278b5DE7e48c8449c9f4F5170613',
            'v3-bnb-deployments',
        ),
        v4Positions('0x7A4a5c919aE2541AeD11041A1AEeE68f1287f95b'),
        acrossSpokePool('0x4e8E101924eDE233C13e2D8622DC8aED2872d505'),
    ],
    42_161: [
        routerListed(
            '0x4C60051384bd2d3C01bfc845Cf5F4b44bcbE9de5',
            'arbitrum',
            '1',
        ),
        routerListed(
            '0xeC8B0F7Ffe3ae75d7FfAb09429e3675bb63503e4',
            'arbitrum',
            '1.2',
        ),
        routerListed(
            '0x5E325eDA8064b456f4781070C0738d849c824258',
            'arbitrum',
            '1.2',
        ),
        routerListed(
            '0xA51afAFe0263b40EdaEf0Df8781eA9aa03E381a3',
            'arbitrum',
            '2.0',
        ),
        routerListed(
            '0x8B844f885672f333Bc0042cB669255f93a4C1E6b',
            'arbitrum',
            '2.1',
        ),
        routerListed(
            '0x2d01411773c8C24805306E89A41F7855C3c4Fe65',
            'arbitrum',
            '2.1',
        ),
        permit2('v3-arbitrum-deployments'),
        wrappedNative(
            '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1',
            'Wrapped Ether',
            'v3-arbitrum-deployments',
        ),
        aavePool(
            '0x794a61358D6845594F94dc1DB02A252b5b4814aD',
            'AaveV3Arbitrum',
        ),
        ...aaveMarket('AaveV3Arbitrum', {
            gateway: '0x5283BEcEd7ADF6D003225C13896E536f2D4264FF',
            rewards: '0x929EC64c34a17401F460460D4B9390518E5B473e',
            debtSwap: '0x63dfa7c09Dc2Ff4030d6B8Dc2ce6262BF898C8A4',
            collateralSwap: '0xF3C3F14dd7BDb7E03e6EBc3bc5Ffc6D66De12251',
            repayWithCollateral: '0xE28E2c8d240dd5eBd0adcab86fbD79df7a052034',
            withdrawSwap: '0x5598BbFA2f4fE8151f45bBA0a3edE1b54B51a0a9',
        }),
        v3Positions(
            '0xC36442b4a4522E871399CD717aBDD847Ab11FE88',
            'v3-arbitrum-deployments',
        ),
        v4Positions('0xd88F38F930b7952f2DB2432Cb002E7abbF3dD869'),
        acrossSpokePool('0xe35e9842fceaCA96570B734083f4a58e8F7C5f2A'),
    ],
    43_114: [
        routerListed(
            '0x82635AF6146972cD6601161c4472ffe97237D292',
            'avalanche',
            '1.2',
        ),
        routerListed(
            '0x4Dae2f939ACf50408e13d58534Ff8c2776d45265',
            'avalanche',
            '1.2',
        ),
        // The V2 router: in Uniswap's Avalanche deployments page, not in `deploy-addresses`.
        router(
            '0x94b75331AE8d42C1b61065089B7d48FE14aA73b7',
            `${UNISWAP_DEPLOYMENTS}/v3-avalanche-deployments`,
        ),
        routerListed(
            '0x8B844f885672f333Bc0042cB669255f93a4C1E6b',
            'avalanche',
            '2.1',
        ),
        routerListed(
            '0x661E93cca42AfacB172121EF892830cA3b70F08d',
            'avalanche',
            '2.1',
        ),
        permit2('v3-avalanche-deployments'),
        wrappedNative(
            '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7',
            'Wrapped AVAX',
            'v3-avalanche-deployments',
        ),
        aavePool(
            '0x794a61358D6845594F94dc1DB02A252b5b4814aD',
            'AaveV3Avalanche',
        ),
        ...aaveMarket('AaveV3Avalanche', {
            gateway: '0x2825cE5921538d17cc15Ae00a8B24fF759C6CDaE',
            rewards: '0x929EC64c34a17401F460460D4B9390518E5B473e',
            debtSwap: '0xE28E2c8d240dd5eBd0adcab86fbD79df7a052034',
            collateralSwap: '0x2Cf641F7C0eac2788A7924B82d6Ca8EB7bAa4E3A',
            repayWithCollateral: '0x5d4D4007A4c6336550DdAa2a7c0d5e7972eebd16',
            withdrawSwap: '0x78F8Bd884C3D738B74B420540659c82f392820e0',
        }),
        v3Positions(
            '0x655C406EBFa14EE2006250925e54ec43AD184f8B',
            'v3-avalanche-deployments',
        ),
        v4Positions('0xB74b1F14d2754AcfcbBe1a221023a5cf50Ab8ACD'),
        acrossSpokePool('0xFE9D541c92E4e90437C7152A00244886dE37a658'),
    ],
    137: [
        routerListed(
            '0x4C60051384bd2d3C01bfc845Cf5F4b44bcbE9de5',
            'polygon',
            '1',
        ),
        routerListed(
            '0x643770E279d5D0733F21d6DC03A8efbABf3255B4',
            'polygon',
            '1.2',
        ),
        routerListed(
            '0xec7BE89e9d109e7e3Fec59c222CF297125FEFda2',
            'polygon',
            '1.2',
        ),
        routerListed(
            '0x1095692A6237d83C6a72F3F5eFEdb9A670C49223',
            'polygon',
            '2.0',
        ),
        routerListed(
            '0x8B844f885672f333Bc0042cB669255f93a4C1E6b',
            'polygon',
            '2.1',
        ),
        routerListed(
            '0xDc264714F68d84CF29BC605589405E78bDBE7C9f',
            'polygon',
            '2.1',
        ),
        permit2('v3-polygon-deployments'),
        wrappedNative(
            '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270',
            'Wrapped POL',
            'v3-polygon-deployments',
        ),
        aavePool('0x794a61358D6845594F94dc1DB02A252b5b4814aD', 'AaveV3Polygon'),
        ...aaveMarket('AaveV3Polygon', {
            gateway: '0xBC302053db3aA514A3c86B9221082f162B91ad63',
            rewards: '0x929EC64c34a17401F460460D4B9390518E5B473e',
            debtSwap: '0xE28E2c8d240dd5eBd0adcab86fbD79df7a052034',
            collateralSwap: '0xC4aff49fCeD8ac1D818a6DCAB063f9f97E66ec5E',
            repayWithCollateral: '0x5d4D4007A4c6336550DdAa2a7c0d5e7972eebd16',
            withdrawSwap: '0x78F8Bd884C3D738B74B420540659c82f392820e0',
        }),
        v3Positions(
            '0xC36442b4a4522E871399CD717aBDD847Ab11FE88',
            'v3-polygon-deployments',
        ),
        v4Positions('0x1Ec2eBf4F37E7363FDfe3551602425af0B3ceef9'),
        acrossSpokePool('0x9295ee1d8C5b022Be115A2AD3c30C72E34e7F096'),
    ],
    10: [
        routerListed(
            '0xb555edF5dcF85f42cEeF1f3630a52A108E55A654',
            'optimism',
            '1',
        ),
        routerListed(
            '0xeC8B0F7Ffe3ae75d7FfAb09429e3675bb63503e4',
            'optimism',
            '1.2',
        ),
        routerListed(
            '0xCb1355ff08Ab38bBCE60111F1bb2B784bE25D7e8',
            'optimism',
            '1.2',
        ),
        routerListed(
            '0x851116D9223fabED8E56C0E6b8Ad0c31d98B3507',
            'optimism',
            '2.0',
        ),
        routerListed(
            '0x8B844f885672f333Bc0042cB669255f93a4C1E6b',
            'optimism',
            '2.1',
        ),
        routerListed(
            '0xC09255D86DB563cBc11C2fCf4a0C512e160111B4',
            'optimism',
            '2.1',
        ),
        permit2('v3-optimism-deployments'),
        wrappedNative(
            '0x4200000000000000000000000000000000000006',
            'Wrapped Ether',
            'v3-optimism-deployments',
        ),
        aavePool(
            '0x794a61358D6845594F94dc1DB02A252b5b4814aD',
            'AaveV3Optimism',
        ),
        ...aaveMarket('AaveV3Optimism', {
            gateway: '0x5f2508cAE9923b02316254026CD43d7902866725',
            rewards: '0x929EC64c34a17401F460460D4B9390518E5B473e',
            debtSwap: '0xE28E2c8d240dd5eBd0adcab86fbD79df7a052034',
            collateralSwap: '0x830C5A67a0C95D69dA5fb7801Ac1773c6fB53857',
            repayWithCollateral: '0x5d4D4007A4c6336550DdAa2a7c0d5e7972eebd16',
            withdrawSwap: '0x78F8Bd884C3D738B74B420540659c82f392820e0',
        }),
        v3Positions(
            '0xC36442b4a4522E871399CD717aBDD847Ab11FE88',
            'v3-optimism-deployments',
        ),
        v4Positions('0x3C3Ea4B57a46241e54610e5f022E5c45859A1017'),
        acrossSpokePool('0x6f26Bf09B1C792e3228e5467807a900A503c0281'),
    ],
}

/** Undefined on a chain with no entries, such as a testnet or a custom network. */
export const findKnownEvmContract = (
    eip155ChainId: number,
    address: Address,
): Optional<KnownEvmContract> =>
    KNOWN_EVM_CONTRACTS[eip155ChainId]?.find(contract =>
        areEvmAddressesEqual(contract.address, address),
    )

/** A spend approval's `knownSpender`, when `spender` is in the registry. */
export const knownSpenderOf = (
    eip155ChainId: Optional<number>,
    spender: string,
): Optional<KnownSpender> => {
    const known =
        eip155ChainId === undefined || !isAddress(spender)
            ? undefined
            : findKnownEvmContract(eip155ChainId, spender)
    if (!known) return undefined
    return {
        name: known.name,
        ...(known.projectDomain && { projectDomain: known.projectDomain }),
    }
}

export const wrappedNativeOf = (eip155ChainId: number): Optional<Address> =>
    KNOWN_EVM_CONTRACTS[eip155ChainId]?.find(
        contract => contract.kind === 'wrapped-native',
    )?.address
