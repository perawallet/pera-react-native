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
    createHash,
    generateKeyPairSync,
    randomBytes,
    sign,
    verify,
} from 'node:crypto'
import {
    algorandAccountsAdapter,
    algorandDescriptor,
    algorandDeviceAdapter,
} from '@perawallet/wallet-core-chain-algorand/testing'
import {
    accountsChainAdapters,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    CHAIN_CAPABILITIES,
    type ChainCapabilities,
} from '@perawallet/wallet-core-chain-contract'
import {
    deviceChainAdapters,
    proofKeyIdOf,
    readDeviceSecretHeader,
    useDeviceStore,
    type KeyProof,
    type KeyProofResult,
    type ProofKey,
} from '@perawallet/wallet-core-device'
import {
    decodeFromBase64,
    setDeviceSecretProvider,
} from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { algo25Account } from '../../__tests__/accounts'
import type { ProvableKey } from '../listProvableKeys'
import { normalProofMessage, proofNetworkOf } from '../message'
import { addKey, resetKeystore } from './fakeProvider'

export const DEVICE = '990001'
export const OTHER_HASH = 'ee'.repeat(32)
const MAX_STORED_KEYS = 500

type Route = 'challenge' | 'proofs' | 'other'
type StoredDevice = {
    hash: string | null
    held: Map<string, string>
    /** The addresses on the device's account list; none means no list. */
    listed?: string[]
}
type Sent = { route: Route; url: string; keys: string[]; nonce?: string }

// Node's own Ed25519, because the JavaScript one takes seconds for these groups.
const pairs = new Map<string, ReturnType<typeof makePair>>()
const makePair = () => generateKeyPairSync('ed25519')
const pairOf = (address: string) => {
    const pair = pairs.get(address) ?? makePair()
    pairs.set(address, pair)
    return pair
}

/** The two proof routes with the server's own rules, behind `fetch`. */
export const server = {
    devices: new Map<string, StoredDevice>(),
    sent: [] as Sent[],
    nonces: [] as string[],
    open: new Map<string, { hash: string; bound: string | null }>(),
    /** Before the request is handled; a Response is the answer instead. */
    before: (async () => undefined) as (
        route: Route,
        count: number,
    ) => Promise<Response | void>,
    /** Once it was handled, before the app reads the answer. */
    after: (async () => undefined) as (
        route: Route,
        count: number,
    ) => Promise<Response | void>,
}

export const refusal = (code: string) =>
    Response.json(
        { status: 422, error: 'Refused.', details: { code } },
        { status: 422 },
    )

const challenge = (
    deviceId: string,
    { secret_hash, keys }: { secret_hash: string; keys: ProofKey[] },
) => {
    if (keys.length < 1 || keys.length > 500) return refusal('schema')
    const device = server.devices.get(deviceId)
    if (!device) return refusal('unknown_device')
    const nonce = randomBytes(32).toString('hex')
    server.nonces.push(nonce)
    server.open.set(nonce, { hash: secret_hash, bound: device.hash })
    const isBound = device.hash === secret_hash
    return Response.json({
        nonce,
        missing: keys.filter(
            key => !isBound || !device.held.has(proofKeyIdOf(key)),
        ),
    })
}

const isValid = (
    deviceId: string,
    hash: string,
    nonce: string,
    { chain, address, signature }: KeyProof,
) =>
    verify(
        null,
        normalProofMessage({
            network: proofNetworkOf('live'),
            chain,
            deviceId,
            secretHash: hash,
            nonce,
            address,
        }),
        pairOf(address).publicKey,
        decodeFromBase64(signature),
    )

const prove = (
    deviceId: string,
    secret: string | null,
    { nonce, proofs }: { nonce: string; proofs: KeyProof[] },
) => {
    if (proofs.length < 1 || proofs.length > 20) return refusal('schema')
    const hash = createHash('sha256')
        .update(Buffer.from(secret ?? '', 'hex'))
        .digest('hex')
    const asked = server.open.get(nonce)
    server.open.delete(nonce)
    const device = server.devices.get(deviceId)
    if (!device || !asked || asked.hash !== hash) {
        return refusal('invalid_nonce')
    }
    const valid = new Set(
        proofs.filter(proof => isValid(deviceId, hash, nonce, proof)),
    )
    if (valid.size > 0 && device.hash !== hash) {
        const isKnown = [...valid].some(
            proof =>
                device.held.get(proofKeyIdOf(proof)) === 'normal' &&
                (!device.listed || device.listed.includes(proof.address)),
        )
        if (device.hash !== asked.bound || (device.hash !== null && !isKnown)) {
            return refusal('device_secret_mismatch')
        }
        device.held.clear()
        device.hash = hash
    }
    const resultOf = (proof: KeyProof): KeyProofResult['result'] => {
        const id = proofKeyIdOf(proof)
        if (!valid.has(proof)) return 'invalid_signature'
        if (!device.held.has(id) && device.held.size >= MAX_STORED_KEYS) {
            return 'too_many_keys'
        }
        device.held.set(id, proof.format)
        return 'proven'
    }
    return Response.json({
        results: proofs.map(proof => ({
            chain: proof.chain,
            address: proof.address,
            result: resultOf(proof),
        })),
    })
}

const PROOF_ROUTE =
    /^https:\/\/[^/]+\/api\/v4\/devices\/(\d+)\/key-proofs\/(challenge\/)?$/

export const answer = async (
    input: RequestInfo | URL,
    init?: RequestInit,
): Promise<Response> => {
    const request = new Request(input, init)
    const match = PROOF_ROUTE.exec(request.url)
    const route: Route = !match ? 'other' : match[2] ? 'challenge' : 'proofs'
    const body = await request.json()
    const keys: ProofKey[] = body.keys ?? body.proofs ?? []
    server.sent.push({
        route,
        url: request.url,
        keys: keys.map(({ address }) => address),
        nonce: body.nonce,
    })
    const count = server.sent.filter(each => each.route === route).length
    const early = await server.before(route, count)
    if (early) return early
    const response = !match
        ? Response.json({ id: DEVICE })
        : route === 'challenge'
          ? challenge(match[1], body)
          : prove(match[1], request.headers.get('X-Device-Secret'), body)
    return (await server.after(route, count)) ?? response
}

export const routesSent = () => server.sent.map(({ route }) => route)
export const keysSent = (route: Route) =>
    server.sent.filter(each => each.route === route).map(({ keys }) => keys)

export const gate = () => {
    let open: () => void = () => undefined
    const opened = new Promise<void>(resolve => {
        open = resolve
    })
    return { open, opened }
}

/** Holds the first request of `route` until `finish`. */
export const holdRequest = (route: Route, when: 'before' | 'after') => {
    const arrived = gate()
    const released = gate()
    server[when] = async (each, count) => {
        if (each !== route || count !== 1) return
        arrived.open()
        await released.opened
    }
    return { arrived: arrived.opened, finish: released.open }
}

/** `count` keys that are in the key store, with their accounts. */
export const makeKeys = (count: number) => {
    const made = Array.from({ length: count }, (_, index) => {
        const address = `ADDR${index}`
        addKey(
            `key-${address}`,
            async data =>
                new Uint8Array(sign(null, data, pairOf(address).privateKey)),
        )
        const key: ProvableKey = {
            chain: 'algorand',
            address,
            chainId: algorandDescriptor.id,
            keyPairId: `key-${address}`,
        }
        return { key, account: algo25Account(address) }
    })
    return {
        keys: made.map(({ key }) => key),
        accounts: made.map(({ account }): WalletAccount => account),
    }
}

export const holds = (...addresses: string[]) =>
    new Map(
        addresses.map((address): [string, string] => [
            `algorand:${address}`,
            'normal',
        ]),
    )

export const HARDWARE_KEY: ProofKey = { chain: 'algorand', address: 'LEDGER' }

export const setHardwareProof = (deviceId = DEVICE) =>
    useDeviceStore.setState({
        hardwareProofs: {
            'algorand/mainnet': {
                deviceId,
                provenAt: { [proofKeyIdOf(HARDWARE_KEY)]: 1 },
            },
        },
    })

export const registrationState = () =>
    useDeviceStore.getState().secretRegistration.live

export const resetRig = () => {
    resetKeystore()
    server.devices.clear()
    server.devices.set(DEVICE, { hash: null, held: new Map() })
    server.sent = []
    server.nonces = []
    server.open.clear()
    server.before = async () => undefined
    server.after = async () => undefined

    const { chains } = getProvider()
    chains.reset()
    chains.register(
        algorandDescriptor,
        Object.fromEntries(
            CHAIN_CAPABILITIES.map(capability => [capability, false]),
        ) as ChainCapabilities,
    )
    deviceChainAdapters.reset()
    deviceChainAdapters.register(algorandDeviceAdapter)
    accountsChainAdapters.reset()
    accountsChainAdapters.register(algorandAccountsAdapter)

    setDeviceSecretProvider(readDeviceSecretHeader)
    useDeviceStore.getState().resetState()
    useDeviceStore.getState().setDeviceID('live', DEVICE)
}
