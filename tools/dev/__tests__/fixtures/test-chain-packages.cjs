// A chain package table holding one package no build ships, for the Metro gate
// spec and for the specs that point generate-config.sh at it through
// CHAIN_PACKAGES_TABLE.

const config = {
    endpoints: { rpc: { isRequired: true, maxUrls: 2 } },
    explorerUrl: 'https://explorer.testchain.example',
    deployment: 'live',
    peraServices: { allowed: ['prices'] },
}

module.exports = {
    CHAIN_PACKAGES: [
        {
            package: '@perawallet/wallet-core-chain-testchain',
            networks: {
                testchain: [
                    { id: 'mainnet', tier: 'mainnet', config },
                    { id: 'devnet', tier: 'testnet', config },
                ],
            },
            mobileStubbedModules: ['src/testchain/entry'],
        },
    ],
}
