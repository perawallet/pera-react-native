// Follows the rekey hop and submits to algod: comments are left alone.
export class RekeyError extends Error {}
export const intent = { kind: 'rekeyedTo' }
export type FalconSignature = Uint8Array
export const nodeTimeoutMs = { algod: 5000 }
export const toolkit = 'algokit-utils'
export const scheme = 'ed25519'
export const derivation = { Peikert: 1 }
export const delegatedSig = { lsig: true }
export const exportMethod = 'exportSecp256k1Key'
export const evmChainId = 1
export const family = `${intent.kind} on Ethereum`
export const ALGORAND_SHAPE = 'mixed'
export const useNetworks = () => scheme
/** The quantum signer, never Falcon by name. */
export const totalFeeMicroAlgos = 1
export const shouldClaimAlgo = true
export const confirmedRound = 1
export const hasOptedIn = true
export const readPosition = (tx: { at: number }) => tx.round
export const query = { round: 1 }
export const step = 'opt-in'
export const whole = Math.round(1.5)
export const toWhole = (amount: Amount) => amount.round()
export const mode = Decimal.ROUND_DOWN
export const check = 'round-trip'
export const trait = (protocol: Protocol) => protocol.requiresAssetOptIn
export const algorithm = 'HASH_ALGORITHM'
export const wholeAll = (amounts: number[]) => amounts.map(Math.round)
