// What the build and the generated registry need to know about this package,
// read through tools/dev/chain-packages.cjs. Plain data: it loads before
// anything is installed or built.

// @ts-check

/** @type {import('../../tools/dev/chain-packages.cjs').ChainPackageDescriptor} */
module.exports = {
    family: 'algorand',
    chains: {
        algorand: {
            position: 1,
            networks: [
                { id: 'mainnet', tier: 'mainnet' },
                { id: 'testnet', tier: 'testnet' },
                { id: 'betanet', tier: 'testnet' },
            ],
        },
    },
    isBuildGated: false,
    uiModule: 'algorand',
    uriSchemes: ['algorand'],
    scopeConfigFields: [],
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
