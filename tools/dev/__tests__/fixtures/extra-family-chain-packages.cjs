// The shipped chain table plus one more family, for chain-registry.test.sh.
// chain-fixture never ships, so its descriptor lives here.

const {
    CHAIN_PACKAGES,
    chainIdsOf,
    toChainPackage,
} = require('../../chain-packages.cjs')

module.exports = {
    CHAIN_PACKAGES: [
        ...CHAIN_PACKAGES,
        toChainPackage('chain-fixture', {
            family: 'fixture',
            chains: {
                fixturehex: {
                    position: CHAIN_PACKAGES.flatMap(chainIdsOf).length + 1,
                    networks: [
                        { id: 'main', tier: 'mainnet' },
                        { id: 'test', tier: 'testnet' },
                    ],
                },
            },
            isBuildGated: true,
            uiModule: 'fixture',
            uriSchemes: ['fixturehex'],
            scopeConfigFields: [{ name: 'rpcUrl', isRequired: true }],
            requestTimeouts: { readMs: 10_000, submitMs: 30_000 },
            addressFormats: {
                listed: { shape: /^fx[0-9a-f]{40}$/i, isCaseSensitive: false },
                logged: /fx[0-9a-f]{40}/i,
            },
            sdks: [],
            lintTerms: { fixturehex: 'fixturehex|Fixturehex' },
        }),
    ],
}
