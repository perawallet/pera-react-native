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

// Every amount in this file is in base units. A summary is built synchronously
// and can't fetch decimals for a dApp-supplied transaction, so conversion to
// display units happens at the UI or persistence edge, using AssetMetadata.decimals.

import type { Decimal } from 'decimal.js'
import type { ChainDescriptor } from './descriptor'
import type { HdPathTemplate } from './hd-path'
import type { I18nKey } from './i18n'
import type { ChainFamily, ChainId, ChainScope, NetworkId } from './identity'

/** An i18n key plus its interpolation params, resolved by the UI. */
export type LocalizedText = { key: I18nKey; params?: Record<string, string> }

export interface AssetRef {
    chainId: ChainId
    /**
     * Chain-native id; the native asset has one too (e.g. `'0'` on Algorand).
     * Opaque outside the chain's package: compare it exactly, and never parse
     * it or change its case.
     */
    assetId: string
}

// Persisted as a storage key. ChainId never contains `/`, so splitting at the
// first `/` is unambiguous even when an assetId contains one.
export const assetRefKey = (ref: AssetRef): string =>
    `${ref.chainId}/${ref.assetId}`

export const isNativeAsset = (
    ref: AssetRef,
    descriptor: Pick<ChainDescriptor, 'id' | 'nativeAsset'>,
): boolean =>
    ref.chainId === descriptor.id &&
    ref.assetId === descriptor.nativeAsset.ref.assetId

export type SigningCurve = 'ed25519' | 'secp256k1'

export type SignatureAlgorithm = 'eddsa' | 'ecdsa' | 'falcon-1024'

/**
 * Named after the standard, never after a chain: chains can share one.
 * `slip10` paths have hardened segments only.
 */
export type DerivationScheme = 'bip32-ed25519' | 'bip32' | 'slip10'

/**
 * None of the three values follows from another: chains on one curve can derive
 * or sign differently. Compare with `isSameSigningScheme`, never by reference.
 */
export interface SigningScheme {
    /** Null for a lattice algorithm, which has no curve. */
    curve: SigningCurve | null
    algorithm: SignatureAlgorithm
    /**
     * How the chain turns a wallet seed and a path into a key of this scheme,
     * null when it doesn't. An imported key keeps its chain's scheme and leaves
     * this unused.
     */
    derivation: DerivationScheme | null
}

export const isSameSigningScheme = (
    a: SigningScheme,
    b: SigningScheme,
): boolean =>
    a.curve === b.curve &&
    a.algorithm === b.algorithm &&
    a.derivation === b.derivation

/** For in-memory map keys and error text; never persisted. */
export const signingSchemeKey = ({
    curve,
    algorithm,
    derivation,
}: SigningScheme): string =>
    `${curve ?? 'none'}/${algorithm}/${derivation ?? 'none'}`

export const isPostQuantumScheme = (scheme: SigningScheme): boolean =>
    scheme.algorithm === 'falcon-1024'

/**
 * Account data only its own chain reads, persisted on the account's chain
 * entry; one member per `ChainFamily`, discriminated by `family`.
 */
export type ChainAccountNative =
    | {
          family: 'algorand'
          /** Present on a multisig account; Algorand derives the address from it. */
          multisig?: {
              version: number
              threshold: number
              addresses: string[]
          }
          /**
           * Present on a post-quantum account; `publicKey` is base64. Kept on the
           * record because a realm that can't open the keystore (the extension's
           * offscreen document) still has to describe the account's signature.
           */
          pq?: {
              scheme: Extract<SignatureAlgorithm, 'falcon-1024'>
              publicKey: string
          }
      }
    | { family: 'evm' }

/**
 * Holding data only its own chain reads, persisted on the holding row; one
 * member per `ChainFamily`, discriminated by `family`.
 */
export type ChainHoldingNative =
    | {
          family: 'algorand'
          isFrozen: boolean
      }
    | { family: 'evm' }

/**
 * Asset data only its own chain reads, persisted on the asset's node row; one
 * member per `ChainFamily`, discriminated by `family`.
 */
export type ChainAssetData =
    | {
          family: 'algorand'
          creatorAddress: string
      }
    | { family: 'evm' }

/**
 * Attempt data only its own chain reads, persisted on the submission attempt;
 * one member per `ChainFamily`, discriminated by `family`. Record it only when
 * the chain's reconciler can always settle the attempt: an attempt carrying it
 * never ages out of the ledger's guards. EVM's member is empty because its
 * reconciler settles by nonce and receipt.
 */
export type ChainSubmissionData =
    | {
          family: 'algorand'
          /** A last-valid round of the group; the group can't land after any member's. */
          lastValid: number
      }
    | { family: 'evm' }

export type AccountChainState =
    | {
          family: 'algorand'
          authAddress?: string
          /** microAlgos. */
          minBalance: Decimal
          status: 'Offline' | 'Online' | 'NotParticipating'
          totalAssetsOptedIn: number
          totalCreatedAssets: number
          totalAppsOptedIn: number
      }
    | {
          family: 'evm'
          /** Transaction count; `pending` includes transactions still in the mempool. */
          nonce: { latest: number; pending: number }
          /** Newest block a received-token history scan has read up to; absent until a scan finishes. */
          tokenScanBlock?: number
          /** Whether a sync ever read every listed token, or its network offers no list to read. Absent: tokens may be held that were never seen. */
          tokenList?: 'read' | 'unavailable'
      }

export interface AccountState {
    address: string
    scope: ChainScope
    /** Display units of the native asset. */
    nativeBalance: Decimal
    /**
     * Base units of the native asset (microAlgos on Algorand), unlike
     * `nativeBalance`: what the chain holds back from spending (Algorand's
     * minimum balance); zero on a chain with no reserve.
     */
    reserveBalance: Decimal
    /** Non-native assets the account holds or has opted in to. */
    heldTokenCount: number
    chainState: AccountChainState
}

export interface Holding {
    assetRef: AssetRef
    amount: Decimal
}

export interface AssetMetadata {
    assetRef: AssetRef
    decimals: number
    name?: string
    symbol?: string
    logoUrl?: string
}

export interface AssetPrice {
    assetRef: AssetRef
    /** USD per whole (display) unit. */
    usdPrice: Decimal
    /** The USD price's move over the last 24 hours, in percent points (3.18 is +3.18%); absent when the source has none. */
    usdChange24hPercent?: Decimal
}

export type TransactionIconKind =
    | 'send'
    | 'receive'
    | 'self'
    | 'swap'
    | 'contract-call'
    | 'approval'
    | 'opt-in'
    | 'opt-out'
    | 'asset-config'
    | 'asset-freeze'
    /** Participation records. */
    | 'consensus'
    | 'unknown'

/**
 * The source's own facts for an asset it reports, so an amount still renders
 * when the asset store doesn't hold that asset. The store's facts win when it does.
 */
export interface AssetDisplayHint {
    symbol: string
    decimals: number
}

export interface BalanceChange {
    assetRef: AssetRef
    /** Signed base units: negative left the account, positive arrived. */
    value: Decimal
    display?: AssetDisplayHint
}

export interface TransactionSummary {
    kind:
        | 'transfer'
        | 'token-transfer'
        | 'nft-transfer'
        | 'contract-call'
        | 'approval'
        | 'swap'
        | 'chain-specific'
    title: LocalizedText
    direction: 'in' | 'out' | 'self' | 'none'
    counterparty?: string
    /** Shown instead of the counterparty's name when set. */
    subtitle?: LocalizedText
    /**
     * Where the row cuts a `subtitle` that doesn't fit: `tail` for a name read from its start,
     * such as a protocol. Absent means middle, which keeps an address's or token id's end visible.
     */
    subtitleEllipsis?: 'tail'
    /** The project behind the contract dealt with ("Uniswap", or an approval's spender "Aave"); a proper noun, never translated. */
    projectName?: string
    /** The project's logo, when Pera has one for it. */
    projectLogoUrl?: string
    /** Unsigned: the sign comes from `direction`. `balanceChanges` carry their own sign. */
    amount?: { assetRef: AssetRef; value: Decimal; display?: AssetDisplayHint }
    /** Shown instead of `amount` when set. */
    balanceChanges?: BalanceChange[]
    /** Title params the UI fills with each asset's stored unit name, keeping the title's own param when the store lacks the asset. */
    titleAssets?: Readonly<Partial<Record<string, AssetRef>>>
    /** The title was guessed from the balance changes, not read from the call. */
    isInferred?: boolean
    /** The title names no action: a contract call nothing decoded or recognised. */
    isActionUnknown?: boolean
    /** The title names a protocol action, such as lending, wrapping or liquidity, rather than a transfer. */
    isProtocolAction?: boolean
    icon: TransactionIconKind
    /** Absent on a confirmed transaction with nothing chain-specific to flag. */
    notice?: TransactionNotice
}

/** A chain-specific state the row and detail must flag, such as pending, failed or replaced. */
export interface TransactionNotice {
    kind: 'warning' | 'error'
    title: LocalizedText
    /** Unix ms. The UI formats it into the title's `since` param. */
    since?: number
}

export type ChainTransactionData =
    | {
          family: 'algorand'
          /** Base64. */
          groupId?: string
          rekeyTo?: string
          closeRemainderTo?: string
      }
    | {
          family: 'evm'
          /** Set on a history record that moves a single NFT; its contract and token id are in the asset id. */
          nft?: {
              standard: 'erc721' | 'erc1155'
              collectionName?: string
          }
          /**
           * What the history says of the transaction's gas, each part only when the
           * backend gives it. `gasLimit` and `gasUsed` are gas units; `gasPrice` is
           * wei per gas, the effective price paid.
           */
          gas?: {
              nonce?: number
              gasLimit?: bigint
              gasUsed?: bigint
              gasPrice?: Decimal
          }
      }

/** Payment-link fields only the parsing chain reads; each family adds a member discriminated by `family`. */
export type ChainPaymentData = {
    family: 'algorand'
    /** The ARC-26 note the user cannot edit. */
    xnote?: string
}

/**
 * A link action only its own chain can build; each family adds a member
 * discriminated by `family`. Algorand keys are base64 or base64url, padded or
 * not, as the link spells them; rounds and dilution are decimal digits; `fee`
 * is microAlgos.
 */
export type ChainActionData = {
    family: 'algorand'
    action: 'keyreg'
    sender: string
    keyregType: 'online' | 'offline'
    voteKey?: string
    selectionKey?: string
    stateProofKey?: string
    voteFirst?: string
    voteLast?: string
    voteKeyDilution?: string
    fee?: Decimal
    note?: string
    xnote?: string
}

export interface UnsignedTransaction {
    scope: ChainScope
    /** Chain-native transaction; only the owning adapter reads it. */
    payload: unknown
    summary: TransactionSummary
    /** What History shows while the transaction is pending; review never reads it. */
    historySummary?: TransactionSummary
    chainData: ChainTransactionData
}

export interface TransactionRecord {
    /** Chain-native transaction id, never a round or block number. */
    id: string
    scope: ChainScope
    status: 'pending' | 'confirmed' | 'failed' | 'replaced'
    /** Unix ms. */
    timestamp?: number
    /** The block, or round, the transaction landed in, on a chain whose history reports one. */
    blockNumber?: number
    /** In the native asset. */
    fee?: Decimal
    /** `fee` is the most the transaction can be charged, not what it paid: a send the chain hasn't listed yet. */
    isFeeMaximum?: boolean
    /**
     * The address that signed the transaction; absent when the history doesn't
     * say. A `direction: 'out'` summary alone doesn't prove the account sent it.
     */
    initiator?: string
    /** Another address signed it, though the history names none; only ever set without `initiator`. */
    isSignedElsewhere?: boolean
    summary: TransactionSummary
    chainData: ChainTransactionData
    swapLeg?: TransactionSwapLeg
}

/** A history record's transaction as one leg of a Pera swap order, as the backend recorded it. */
export interface TransactionSwapLeg {
    orderId: string
    /** `source` pays the order in; `payout` and `refund` come back from the provider. */
    role: 'source' | 'payout' | 'refund'
}

/**
 * A transaction as its own chain's review and detail UI reads it. Only the
 * chain named by `family` reads `transaction`, the way only the owning
 * adapter reads `UnsignedTransaction.payload`.
 */
export interface TransactionNative {
    family: ChainFamily
    transaction: unknown
}

export type TransferIntent = {
    kind: 'transfer'
    from: string
    to: string
    assetRef: AssetRef
    /** Base units. */
    amount: Decimal
    note?: string
}

/** Only built by a chain whose accounts must opt in before they can hold an asset. */
export type AssetOptInIntent = {
    kind: 'asset-opt-in'
    account: string
    assetRef: AssetRef
}

/** A standing permission an account has given another party over its tokens. */
export type TokenApproval =
    | {
          kind: 'allowance'
          assetRef: AssetRef
          /** In the chain's address format. */
          spender: string
          /** Base units of the token; absent when unlimited. */
          amount?: Decimal
          knownSpender?: KnownSpender
          /**
           * The contract holding the allowance when it isn't the token's own,
           * such as Permit2; revoking it is a call to this contract.
           */
          via?: { contract: string; name: string }
      }
    | {
          kind: 'collection'
          /** The collection's contract in the chain's address format. */
          collection: string
          collectionName?: string
          /** May move every item the account holds in `collection`. */
          spender: string
          knownSpender?: KnownSpender
      }

/** Only built by a chain whose tokens carry standing approvals; withdraws the approval entirely. */
export type ApprovalRevokeIntent = {
    kind: 'approval-revoke'
    account: string
    approval: TokenApproval
}

export type TransactionIntent =
    | TransferIntent
    | AssetOptInIntent
    | ApprovalRevokeIntent

export interface BuildContext {
    scope: ChainScope
    chainState?: AccountChainState
    /** The speed to price at; unset means `'normal'`. A chain without presets ignores it. */
    feePreset?: FeePreset
    /**
     * In base units of the native asset: the most the sender confirmed the send may be charged. A
     * chain that prices at build keeps its worst case within it and refuses to build when it can't.
     */
    maxFee?: Decimal
}

/** Slowest first, which is the display order. */
export const FEE_PRESETS = ['slow', 'normal', 'fast'] as const

export type FeePreset = (typeof FEE_PRESETS)[number]

/** Both amounts are in base units of the native asset. */
export interface FeePresetEstimate {
    /** The expected cost. */
    amount: Decimal
    /** The most the transaction can be charged; the sender's balance must cover it on top of what it sends. */
    maxAmount: Decimal
    /** Expected seconds until the transaction lands at this preset; a whole number, at least 1. */
    estimatedWaitSeconds: number
}

export interface FeeEstimate {
    assetRef: AssetRef
    /** In base units of `assetRef`. With `presets` set, equals `presets[context.feePreset ?? 'normal'].amount`. */
    amount: Decimal
    /** Set by a chain whose `protocol.feeModel` is `'gas'`. */
    presets?: Record<FeePreset, FeePresetEstimate>
}

/** Opaque; only the adapter that issued it can interpret it. */
export type SyncCursor = string

export interface PageRef {
    cursor: string
    limit?: number
}

export interface Page<T> {
    items: T[]
    next?: PageRef
}

export interface SigningRequest {
    requestIndex: number
    signer: string
    scheme: SigningScheme
    /** Final bytes to sign: any hashing or domain prefix is already applied, and the key store adds none. */
    payload: Uint8Array
    /**
     * What a hardware signer takes when it hashes on-device: Algorand's
     * prefix-free msgpack transaction, Ethereum's EIP-2718 unsigned
     * serialization. Only devices read it; the key store signs `payload`.
     * Every transaction planner sets it; a request without one can't be
     * signed on a device.
     */
    devicePayload?: Uint8Array
}

export interface Signature {
    requestIndex: number
    signer: string
    scheme: SigningScheme
    bytes: Uint8Array
}

export interface SignedTransaction {
    scope: ChainScope
    id: string
    bytes: Uint8Array
}

export interface TransactionReceipt {
    id: string
    scope: ChainScope
    status: 'confirmed' | 'failed'
}

export interface DeriveOpts {
    scheme: SigningScheme
    /** Address encoding can differ per network (e.g. a bech32 testnet prefix). */
    networkId: NetworkId
    /** Set only for a declared path other than the chain's first. The chain must give such a key an id of its own, or throw `HdPathUnsupportedError` if it can't derive on it. */
    hdPath?: HdPathTemplate
}

export interface PaymentUriOpts {
    assetRef?: AssetRef
    /** Whole base units of the asset (microAlgos for ALGO). */
    amount?: Decimal
    label?: string
    note?: string
    /** Unset in a parsed URI that names no network; the current network applies. A chain whose URIs carry no network ignores it. */
    networkId?: NetworkId
}

/** Field names and values come from the requester and are never translated. */
export type MessageTreeNode =
    | { label: string; value: string }
    | { label: string; children: MessageTreeNode[] }

export interface SpendAllowance {
    assetRef: AssetRef
    /** Base units of assetRef; absent when unlimited. */
    amount?: Decimal
    /** Set when the allowance is one non-fungible token; `collection` is its contract in the chain's address format, `tokenId` a decimal string. */
    nft?: { collection: string; tokenId: string }
    /** Set when the allowance is every token of an NFT collection; assetRef then names its contract and there is no amount. */
    isEntireCollection?: true
}

/** A spender in the chain's well-known contract registry; `name` is a proper noun, never translated. */
export interface KnownSpender {
    name: string
    projectDomain?: string
}

export interface SpendApproval {
    /** Requester-supplied, in the chain's address format. */
    spender: string
    knownSpender?: KnownSpender
    /** Set when it can only pay each amount to `spender`, once: `spender` is a recipient, not someone given access. */
    isTransfer?: true
    /** One per asset, in message order; never empty. */
    allowances: SpendAllowance[]
    /** Unix ms after which the approval can't be used; absent when it never lapses. */
    deadline?: number
    /** deadline is absent or more than a year out. */
    isLongLived: boolean
    /**
     * When the signature itself can be submitted, set only where that differs
     * from `deadline` (a signed permit that leaves a lasting allowance).
     */
    signature?: SpendSignatureWindow
}

export interface SpendSignatureWindow {
    /** Unix ms after which the signature can't be submitted; absent when it never lapses. */
    deadline?: number
    /** deadline is absent or more than a year after the summary was built. */
    isLongLived: boolean
}

/**
 * Unix ms after which a signed approval can't be submitted; undefined when it
 * never lapses. Without a separate signature window (a one-time transfer) the
 * approval's own deadline bounds the signature.
 */
export const spendSubmitDeadlineOf = (
    approval: SpendApproval,
): number | undefined =>
    approval.signature ? approval.signature.deadline : approval.deadline

// A device clock running ahead would refuse a permit the contract still accepts;
// the contract enforces the real deadline, so a late signature only fails there.
const SUBMIT_DEADLINE_GRACE_MS = 60_000

/** Unix ms from which the wallet refuses to sign: the submit deadline plus a clock-skew grace. */
export const spendSigningCutoffOf = (
    approval: SpendApproval,
): number | undefined => {
    const submitBy = spendSubmitDeadlineOf(approval)
    return submitBy === undefined
        ? undefined
        : submitBy + SUBMIT_DEADLINE_GRACE_MS
}

/**
 * The CAIP-122 data model shared by SIWE, SIWS and Algorand's sign-in. Each
 * chain owns the serialisation and the signature `type`, so neither is here.
 */
export type SiwxMessage = {
    /** The scheme the message names before its domain, when it names one. */
    scheme?: string
    domain: string
    address: string
    uri: string
    version: string
    chainId: string
    statement?: string
    nonce?: string
    issuedAt?: string
    expirationTime?: string
    notBefore?: string
    requestId?: string
    resources?: string[]
}

/** A capability a sign-in delegates to the site; requester text, never translated. */
export interface SignInGrant {
    /** The resource the abilities apply to, e.g. a URL or a DID. */
    target: string
    /** Namespaced ability names, e.g. `crud/update`. */
    abilities: string[]
}

/** A sign-in message, checked against the request it arrived in. */
export interface SignInSummary {
    /** Requester text, never translated. */
    message: SiwxMessage
    /** The network `message.chainId` names; absent when the wallet knows no such network. */
    messageScope?: ChainScope
    /** The message names an address other than the request's signer. */
    isOtherAddress: boolean
    /** The message names a chain other than the network the request is signed on. */
    isOtherChain: boolean
    /** What the message's capability resources grant the site, in message order. */
    grants: SignInGrant[]
    /** A capability resource could not be read, so it grants something unknown. */
    hasUnreadableGrants: boolean
    /** The message strays from the sign-in format, so the site may read it differently than shown. */
    isMalformed: boolean
}

export interface MessageSummary {
    kind: 'text' | 'typed-data' | 'raw'
    title: LocalizedText
    preview?: string
    /** Set for kind `'typed-data'`: the signed fields, in schema order. */
    tree?: MessageTreeNode[]
    /** Set on kind `'typed-data'` when signing lets someone else move the signer's assets. */
    spendApproval?: SpendApproval
    /** Set on kind `'text'` when the text is a sign-in message. */
    signIn?: SignInSummary
}

export interface MessageRequest {
    scope: ChainScope
    /** The kind of signature asked for; a chain's message signer lists the methods it signs. */
    method: string
    signer: string
    /** Chain-native; only the owning adapter reads it. */
    payload: unknown
}

export interface SignedMessage {
    scope: ChainScope
    signature: Signature
}
