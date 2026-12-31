// What the build and the generated registry need to know about this package,
// read through tools/dev/chain-packages.cjs. Plain data: it loads before
// anything is installed or built.

// @ts-check

// The Pera services a network's env var may name.
const PERA_SERVICES = [
    'prices',
    'assets',
    'history',
    'blockFollowing',
    'nfts',
    'contracts',
    'simulations',
    'approvals',
    'tokenSearch',
]

/**
 * @param {string} id
 * @param {'mainnet' | 'testnet'} tier
 * @param {string} displayName
 * @param {number} eip155ChainId
 * @param {string} explorerUrl
 */
const network = (id, tier, displayName, eip155ChainId, explorerUrl) => ({
    id,
    tier,
    displayName,
    eip155ChainId,
    config: {
        // The main node, then at most one public fallback.
        endpoints: { rpc: { isRequired: true, maxUrls: 2 } },
        explorerUrl,
        deployment: /** @type {const} */ (
            tier === 'mainnet' ? 'live' : 'developer'
        ),
        peraServices: { allowed: PERA_SERVICES },
    },
})

/**
 * @param {number} eip155ChainId
 * @param {string} explorerUrl
 */
const mainnet = (eip155ChainId, explorerUrl) =>
    network('mainnet', 'mainnet', 'Mainnet', eip155ChainId, explorerUrl)

/**
 * @param {string} id
 * @param {string} displayName
 * @param {number} eip155ChainId
 * @param {string} explorerUrl
 */
const testnet = (id, displayName, eip155ChainId, explorerUrl) =>
    network(id, 'testnet', displayName, eip155ChainId, explorerUrl)

/** @type {import('../../tools/dev/chain-packages.cjs').ChainPackageDescriptor} */
module.exports = {
    family: 'evm',
    dappProvider: 'eip1193',
    chains: {
        ethereum: {
            position: 2,
            networks: [
                mainnet(1, 'https://etherscan.io'),
                testnet(
                    'sepolia',
                    'Sepolia',
                    11_155_111,
                    'https://sepolia.etherscan.io',
                ),
            ],
        },
        base: {
            position: 3,
            networks: [
                mainnet(8453, 'https://basescan.org'),
                testnet(
                    'sepolia',
                    'Sepolia',
                    84_532,
                    'https://sepolia.basescan.org',
                ),
            ],
        },
        bsc: {
            position: 4,
            networks: [
                mainnet(56, 'https://bscscan.com'),
                testnet(
                    'testnet',
                    'Testnet',
                    97,
                    'https://testnet.bscscan.com',
                ),
            ],
        },
        arbitrum: {
            position: 5,
            networks: [
                mainnet(42_161, 'https://arbiscan.io'),
                testnet(
                    'sepolia',
                    'Sepolia',
                    421_614,
                    'https://sepolia.arbiscan.io',
                ),
            ],
        },
        avalanche: {
            position: 6,
            networks: [
                mainnet(43_114, 'https://snowtrace.io'),
                testnet('fuji', 'Fuji', 43_113, 'https://testnet.snowtrace.io'),
            ],
        },
        polygon: {
            position: 7,
            networks: [
                mainnet(137, 'https://polygonscan.com'),
                testnet('amoy', 'Amoy', 80_002, 'https://amoy.polygonscan.com'),
            ],
        },
        optimism: {
            position: 8,
            networks: [
                mainnet(10, 'https://optimistic.etherscan.io'),
                testnet(
                    'sepolia',
                    'Sepolia',
                    11_155_420,
                    'https://sepolia-optimism.etherscan.io',
                ),
            ],
        },
    },
    modulesExport: 'evmChainModules',
    isBuildGated: true,
    uiModule: 'ethereum',
    // EIP-681 payment links. Other installed wallets claim it too and the OS
    // picks one; Pera's own surfaces issue perawallet:// with chain=.
    uriSchemes: ['ethereum'],
    hasPartnerServices: false,
    // One request carries a JSON-RPC batch of up to 100 calls, so reads get
    // more room than a single algod GET.
    requestTimeouts: { readMs: 15_000, submitMs: 30_000 },
    addressFormats: {
        listed: { shape: /^0x[0-9a-f]{40}$/i, isCaseSensitive: false },
        // The end lookahead keeps 64-hex transaction hashes readable. Log
        // topics and ABI arguments pad an address with 24 zeros; 8 more make
        // it a number.
        logged: /0x(?:0{24}(?!0{8}))?[0-9a-f]{40}(?![0-9a-f])/i,
    },
    sdks: ['viem'],
    lintTerms: {
        secp256k1: 'secp256k1|Secp256k1|SECP256K1',
        ethereum: 'ethereum|Ethereum|ETHEREUM',
        evm: String.raw`\bevm|Evm|EVM`,
    },
}
