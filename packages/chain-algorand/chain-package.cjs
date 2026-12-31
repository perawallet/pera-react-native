// What the build and the generated registry need to know about this package,
// read through tools/dev/chain-packages.cjs. Plain data: it loads before
// anything is installed or built.

// @ts-check

// One credential for both Pera-facing networks. Betanet's tokens stay fixed and
// empty: its hosts are third party, so our keys can't go there.
const ALGOD_TOKEN = { env: 'ALGOD_API_KEY', key: 'algodApiKey' }
const INDEXER_TOKEN = { env: 'INDEXER_API_KEY', key: 'indexerApiKey' }

/** @type {import('../../tools/dev/chain-packages.cjs').ChainPackageDescriptor} */
module.exports = {
    family: 'algorand',
    dappProvider: 'pera',
    chains: {
        algorand: {
            position: 1,
            isHome: true,
            customNode: {
                requiredFields: [
                    'algodUrl',
                    'indexerUrl',
                    'genesisHash',
                    'genesisId',
                ],
            },
            networks: [
                {
                    id: 'mainnet',
                    tier: 'mainnet',
                    config: {
                        endpoints: {
                            algod: {
                                env: 'MAINNET_ALGOD_URL',
                                key: 'mainnetAlgodUrl',
                                fallback: 'https://mainnet-api.algonode.cloud',
                            },
                            indexer: {
                                env: 'MAINNET_INDEXER_URL',
                                key: 'mainnetIndexerUrl',
                                fallback: 'https://mainnet-idx.algonode.cloud',
                            },
                        },
                        explorerUrl: {
                            env: 'MAINNET_EXPLORER_URL',
                            key: 'mainnetExplorerUrl',
                            fallback: 'https://explorer.perawallet.app',
                        },
                        // Empty by default: MainNet has no faucet.
                        dispenserUrl: {
                            env: 'MAINNET_DISPENSER_URL',
                            key: 'mainnetDispenserUrl',
                        },
                        params: {
                            genesisHash: {
                                env: 'MAINNET_GENESIS_HASH',
                                key: 'mainnetGenesisHash',
                                fallback:
                                    'wGHE2Pwdvd7S12BL5FaOP20EGYesN73ktiC1qzkkit8=',
                            },
                            genesisId: 'mainnet-v1.0',
                            algodToken: ALGOD_TOKEN,
                            indexerToken: INDEXER_TOKEN,
                        },
                        deployment: 'live',
                        peraServices: 'all',
                    },
                },
                {
                    id: 'testnet',
                    tier: 'testnet',
                    config: {
                        endpoints: {
                            algod: {
                                env: 'TESTNET_ALGOD_URL',
                                key: 'testnetAlgodUrl',
                                fallback: 'https://testnet-api.algonode.cloud',
                            },
                            indexer: {
                                env: 'TESTNET_INDEXER_URL',
                                key: 'testnetIndexerUrl',
                                fallback: 'https://testnet-idx.algonode.cloud',
                            },
                        },
                        explorerUrl: {
                            env: 'TESTNET_EXPLORER_URL',
                            key: 'testnetExplorerUrl',
                            fallback: 'https://testnet.explorer.perawallet.app',
                        },
                        dispenserUrl: 'https://lora.algokit.io/testnet/fund/',
                        params: {
                            genesisHash: {
                                env: 'TESTNET_GENESIS_HASH',
                                key: 'testnetGenesisHash',
                                fallback:
                                    'SGO1GKSzyE7IEPItTxCByw9x8FmnrCDexi9/cOUJOiI=',
                            },
                            genesisId: 'testnet-v1.0',
                            algodToken: ALGOD_TOKEN,
                            indexerToken: INDEXER_TOKEN,
                        },
                        deployment: 'developer',
                        peraServices: 'all',
                    },
                },
                {
                    id: 'betanet',
                    tier: 'testnet',
                    config: {
                        endpoints: {
                            algod: {
                                env: 'BETANET_ALGOD_URL',
                                key: 'betanetAlgodUrl',
                                fallback: 'https://betanet-api.algonode.cloud',
                            },
                            indexer: {
                                env: 'BETANET_INDEXER_URL',
                                key: 'betanetIndexerUrl',
                                fallback: 'https://betanet-idx.algonode.cloud',
                            },
                        },
                        explorerUrl: {
                            env: 'BETANET_EXPLORER_URL',
                            key: 'betanetExplorerUrl',
                            fallback: 'https://lora.algokit.io/betanet',
                        },
                        dispenserUrl: 'https://lora.algokit.io/betanet/fund/',
                        params: {
                            genesisHash: {
                                env: 'BETANET_GENESIS_HASH',
                                key: 'betanetGenesisHash',
                                fallback:
                                    'mFgazF+2uRS1tMiL9dsj01hJGySEmPN28B/TjjvpVW0=',
                            },
                            genesisId: 'betanet-v1.0',
                            algodToken: '',
                            indexerToken: '',
                        },
                    },
                },
            ],
        },
    },
    hasPartnerServices: true,
    isBuildGated: false,
    uiModule: 'algorand',
    uriSchemes: ['algorand'],
    requestTimeouts: { readMs: 10_000, submitMs: 30_000 },
    addressFormats: {
        listed: { shape: /^[a-z2-7]{58}$/i, isCaseSensitive: false },
        // Unanchored, so a longer base32 run holding an address is masked too.
        logged: /[A-Z2-7]{58}/,
    },
    sdks: ['algosdk', '@algorandfoundation/algokit-utils'],
    lintTerms: {
        // Word-bounded so `useNetworks` stays legal; most others match inside
        // names (`rekeyed`, `ARC59_APP_ID`, `AsbImport…`).
        Networks: String.raw`\bNetworks\b`,
        algorand: 'algorand|Algorand|ALGORAND',
        rekey: 'rekey|Rekey|REKEY',
        arc59: 'arc59|Arc59|ARC59',
        asb: 'asb|Asb|ASB',
        falcon: 'falcon|Falcon|FALCON',
        algod: 'algod|Algod|ALGOD',
        algokit: 'algokit|Algokit|AlgoKit|ALGOKIT',
        peikert: 'peikert|Peikert|PEIKERT',
        lsig: 'lsig|Lsig|LSig|LSIG',
        microAlgo: '[mM]icro_?[aA]lgo|MICRO_?ALGO',
        // A bare lowercase `algo` also reads as "algorithm", so it passes.
        Algo: String.raw`\bAlgos?\b|\b[aA]lgos?[A-Z]|[a-z]Algos?\b|[a-z]Algos?[A-Z]|\bALGOS?\b|\bALGOS?_|_ALGOS?\b|_ALGOS?_`,
        round: String.raw`\b[rR]ounds?([^-\w]|$)|-rounds?\b|\bround-(time|number)|\bround(s_|_)|_rounds?(\b|_)|[a-z0-9]Rounds?\b|[rR]ound(Time|Number|Tx)|[A-Z0-9]_ROUNDS?(\b|_)`,
        'opt-in': String.raw`\b[oO]pt(ed)?[- _]?[iI]ns?(\b|[A-Z_])|[a-z0-9_]Opt(ed)?Ins?(\b|[A-Z_])|_opt(ed)?_ins?(\b|_)|OPT(ED)?_INS?(\b|_)`,
    },
}
