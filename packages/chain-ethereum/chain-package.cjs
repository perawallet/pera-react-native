// What the build and the generated registry need to know about this package,
// read through tools/dev/chain-packages.cjs. Plain data: it loads before
// anything is installed or built.

// @ts-check
/* eslint-disable @typescript-eslint/no-require-imports */

/** @type {import('../../tools/dev/chain-packages.cjs').ChainPackageDescriptor} */
module.exports = {
    family: 'evm',
    // chain-contract types its EVM chain ids from the same file.
    chains: require('../chain-contract/src/models/evm-networks.json'),
    modulesExport: 'evmChainModules',
    isBuildGated: true,
    uiModule: 'ethereum',
    // EIP-681 payment links. Other installed wallets claim it too and the OS
    // picks one; Pera's own surfaces issue perawallet:// with chain=.
    uriSchemes: ['ethereum'],
    scopeConfigFields: [
        { name: 'rpcUrl', isRequired: true },
        { name: 'peraServices', isRequired: false },
    ],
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
