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

// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { webcrypto } from 'node:crypto'
import {
    derivePasskeyCredential,
    derivePasskeyMainKey,
    type DerivedPasskeyCredential,
} from '@perawallet/wallet-core-passkeys'
import {
    restorePasskeyPrfRoots,
    useCloudBackupPasskeyImport,
    type ResolvedSeed,
} from '../useCloudBackupPasskeyImport'

const subtle = webcrypto.subtle as unknown as SubtleCrypto
const ENTROPY = new Uint8Array(32).fill(7)

const writeEntry = vi.fn()
const engine = vi.hoisted(() => ({ isEngine: false }))
const deriveEngineEntry = vi.fn().mockResolvedValue('written')
const ensureMainKey = vi.fn<(seedKeyId: string) => Promise<string>>()
const engineEntryExists = vi.fn().mockReturnValue(false)
const refreshIdentities = vi.fn().mockResolvedValue(undefined)
const entryExists = vi.fn().mockReturnValue(false)
// A fresh copy per call, like the real resolver: the import zeroes what it is
// handed, so a shared buffer would be blanked for every later test.
const resolveEntropy = vi.fn(async (seedAddress: string) =>
    seedAddress === 'SEEDADDRESS'
        ? { seedKeyId: 'local-seed-id', entropy: new Uint8Array(ENTROPY) }
        : null,
)

const resolveSeedKeyId = vi.fn(async (seedAddress: string, _chainId: string) =>
    seedAddress === 'SEEDADDRESS' ? 'local-seed-id' : null,
)
const isSeedOfScheme = vi.fn<(seedKeyId: string, scheme: string) => boolean>()
vi.mock('../useResolveSeedEntropyForBackup', () => ({
    isBackupSeedOfScheme: (seedKeyId: string, scheme: string) =>
        isSeedOfScheme(seedKeyId, scheme),
    resolveBackupSeedKeyId: (seedAddress: string, chainId: string) =>
        resolveSeedKeyId(seedAddress, chainId),
}))

const candidateKeys = vi.fn<() => Promise<unknown[]>>()
vi.mock('../useListPasskeysForBackup', () => ({
    collectCandidateKeys: () => candidateKeys(),
}))
const restorePrfRoot = vi.fn(
    async (_key: unknown, _privateKey: Uint8Array, _parentKeyId: string) =>
        true,
)
const readStoredKey = vi.fn<(id: string) => Promise<Uint8Array | null>>()
const disposeReader = vi.fn(async () => {})

vi.mock('@perawallet/wallet-core-passkeys', async importOriginal => {
    const actual =
        await importOriginal<
            typeof import('@perawallet/wallet-core-passkeys')
        >()
    return {
        ...actual,
        // Spied, not replaced, so a test can inspect the real key material.
        derivePasskeyCredential: vi.fn(actual.derivePasskeyCredential),
        derivePasskeyMainKey: vi.fn(actual.derivePasskeyMainKey),
        writeNativePasskeyEntry: (...args: unknown[]) => writeEntry(...args),
        nativePasskeyEntryExists: (...args: unknown[]) => entryExists(...args),
        storesPasskeysInEngine: () => engine.isEngine,
        deriveEnginePasskeyEntry: (...args: unknown[]) =>
            deriveEngineEntry(...args),
        ensureSeedMainKey: (seedKeyId: string) => ensureMainKey(seedKeyId),
        restoreNativePasskeyPrfRoot: (
            key: unknown,
            privateKey: Uint8Array,
            parentKeyId: string,
        ) => restorePrfRoot(key, privateKey, parentKeyId),
        createPasskeyPrivateKeyReader: () =>
            Object.assign((id: string) => readStoredKey(id), {
                dispose: disposeReader,
            }),
        enginePasskeyEntryExists: (...args: unknown[]) =>
            engineEntryExists(...args),
        usePasskeyAutofillService: () => ({
            refreshCredentialIdentities: refreshIdentities,
        }),
    }
})

// The credentials derived since the spy was last cleared.
const derivedSinceClear = (): Promise<DerivedPasskeyCredential[]> =>
    Promise.all(
        vi.mocked(derivePasskeyCredential).mock.results.map(r => r.value),
    )

const toBase64 = (bytes: Uint8Array): string =>
    Buffer.from(bytes).toString('base64')

const deriveFromSeed = async (identity: string, counter: number) =>
    derivePasskeyCredential({
        mainKey: await derivePasskeyMainKey(ENTROPY, subtle),
        origin: 'webauthn.io',
        identity,
        counter,
    })

const buildPayload = async (
    overrides: { identity?: string; counter?: number } & Record<
        string,
        unknown
    > = {},
) => {
    const identity = overrides.identity ?? 'alice'
    const counter = overrides.counter ?? 0
    // Derived with the same counter the payload carries, or the public key
    // would not match and every such payload would skip.
    const derived = await deriveFromSeed(identity, counter)
    return {
        credentialId: derived.credentialId,
        origin: 'webauthn.io',
        identity,
        counter,
        publicKeySpkiDer: toBase64(derived.publicKeySpkiDer),
        seedAddress: 'SEEDADDRESS',
        userId: 'dXNlcg==',
        userName: 'alice',
        displayName: 'Alice',
        createdAt: 1,
        ...overrides,
    }
}

/** A credential as a build that backs up its key writes it: no derivation
 *  inputs, so only the secret can restore it. */
const buildPulledWithSecret = async (identity = 'carol') => {
    const derived = await deriveFromSeed(identity, 0)
    return {
        payload: {
            credentialId: derived.credentialId,
            origin: 'webauthn.io',
            publicKeySpkiDer: toBase64(derived.publicKeySpkiDer),
            userId: 'dXNlcg==',
            createdAt: 1,
        },
        secret: {
            credentialId: derived.credentialId,
            privateKey: toBase64(derived.privateKey),
        },
    }
}

const withoutSecret = async (
    overrides: Parameters<typeof buildPayload>[0] = {},
) => ({ payload: await buildPayload(overrides), secret: null })

describe('useCloudBackupPasskeyImport', () => {
    beforeEach(() => {
        writeEntry.mockReset()
        refreshIdentities.mockReset().mockResolvedValue(undefined)
        entryExists.mockReturnValue(false)
        resolveEntropy.mockClear()
        engine.isEngine = false
        deriveEngineEntry.mockReset().mockResolvedValue('written')
        engineEntryExists.mockReset().mockReturnValue(false)
        resolveSeedKeyId.mockClear()
        isSeedOfScheme.mockReset().mockReturnValue(true)
        ensureMainKey
            .mockReset()
            .mockImplementation(async seedKeyId => `${seedKeyId}-passkey-main`)
    })

    describe('with a backed-up private key', () => {
        it('writes the credential without its wallet being on this device', async () => {
            const pulled = await buildPulledWithSecret()
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            const summary = await result.current.importPasskeys([pulled])

            expect(summary.imported).toBe(1)
            expect(resolveEntropy).not.toHaveBeenCalled()
            expect(writeEntry).toHaveBeenCalledWith(
                expect.objectContaining({
                    credentialId: pulled.payload.credentialId,
                    parentKeyId: undefined,
                    createdAtMs: pulled.payload.createdAt,
                }),
            )
        })

        describe('and recorded PRF inputs', () => {
            const PRF = {
                scheme: 'pbkdf2-p256',
                userHandle: 'dXNlcg==',
                seedAddress: 'SEEDADDRESS',
            }

            const importWithPrf = async (
                prf: Omit<typeof PRF, 'seedAddress'> = PRF,
            ) => {
                const pulled = await buildPulledWithSecret()
                const { result } = renderHook(() =>
                    useCloudBackupPasskeyImport('algorand', resolveEntropy),
                )
                return result.current.importPasskeys([
                    { ...pulled, payload: { ...pulled.payload, prf } },
                ])
            }

            it("points the credential at its own seed's main key, minted when missing", async () => {
                const summary = await importWithPrf()

                expect(summary.imported).toBe(1)
                expect(ensureMainKey).toHaveBeenCalledExactlyOnceWith(
                    'local-seed-id',
                )
                expect(writeEntry).toHaveBeenCalledWith(
                    expect.objectContaining({
                        prf: PRF,
                        parentKeyId: 'local-seed-id-passkey-main',
                    }),
                )
            })

            it.each([
                [
                    'the seed is not here',
                    () => resolveSeedKeyId.mockResolvedValueOnce(null),
                ],
                [
                    'its main key cannot be minted',
                    () =>
                        ensureMainKey.mockRejectedValueOnce(
                            new Error('locked'),
                        ),
                ],
            ])('writes it without a parent when %s', async (_, arrange) => {
                arrange()

                const summary = await importWithPrf()

                expect(summary.imported).toBe(1)
                expect(writeEntry).toHaveBeenCalledWith(
                    expect.objectContaining({
                        prf: PRF,
                        parentKeyId: undefined,
                    }),
                )
            })

            it('writes it without a parent and never looks for a seed when the backup could not name one', async () => {
                const { seedAddress: _seedAddress, ...unnamed } = PRF

                const summary = await importWithPrf(unnamed)

                expect(summary.imported).toBe(1)
                expect(resolveSeedKeyId).not.toHaveBeenCalled()
                expect(writeEntry).toHaveBeenCalledWith(
                    expect.objectContaining({
                        prf: unnamed,
                        parentKeyId: undefined,
                    }),
                )
            })

            it('pins a secret rooted in an account root to that seed and mints nothing', async () => {
                const prf = { ...PRF, scheme: 'bip39' }

                await importWithPrf(prf)

                expect(isSeedOfScheme).toHaveBeenCalledWith(
                    'local-seed-id',
                    'bip39',
                )
                expect(ensureMainKey).not.toHaveBeenCalled()
                expect(writeEntry).toHaveBeenCalledWith(
                    expect.objectContaining({
                        prf,
                        parentKeyId: 'local-seed-id',
                    }),
                )
            })

            it.each([
                [
                    'is not here',
                    () => resolveSeedKeyId.mockResolvedValueOnce(null),
                ],
                [
                    'roots another scheme here',
                    () => isSeedOfScheme.mockReturnValue(false),
                ],
            ])(
                'names no parent for an account root whose seed %s',
                async (_, arrange) => {
                    arrange()

                    await importWithPrf({ ...PRF, scheme: 'bip39' })

                    expect(writeEntry).toHaveBeenCalledWith(
                        expect.objectContaining({ parentKeyId: undefined }),
                    )
                },
            )

            it('mints no main key for a secret this platform keys by another handle', async () => {
                const summary = await importWithPrf({
                    ...PRF,
                    userHandle: 'alice@example.com',
                })

                expect(summary.imported).toBe(1)
                expect(resolveSeedKeyId).not.toHaveBeenCalled()
                expect(ensureMainKey).not.toHaveBeenCalled()
                expect(writeEntry).toHaveBeenCalledWith(
                    expect.objectContaining({ parentKeyId: undefined }),
                )
            })

            it('still writes the credential when the seed lookup fails', async () => {
                resolveSeedKeyId.mockRejectedValueOnce(new Error('locked'))

                const summary = await importWithPrf()

                expect(summary.imported).toBe(1)
            })
        })

        it('leaves the PRF root unset when the backup never recorded one', async () => {
            const pulled = await buildPulledWithSecret()
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            await result.current.importPasskeys([pulled])

            expect(writeEntry).toHaveBeenCalledWith(
                expect.objectContaining({ prf: undefined }),
            )
        })

        it('prefers the secret over a seed it could re-derive from', async () => {
            const pulled = {
                payload: await buildPayload(),
                secret: (await buildPulledWithSecret('alice')).secret,
            }
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            const summary = await result.current.importPasskeys([pulled])

            expect(summary.imported).toBe(1)
            expect(resolveEntropy).not.toHaveBeenCalled()
        })

        it('writes nothing once the sync is stopped', async () => {
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )
            const isAborted = vi.fn(() => true).mockReturnValueOnce(false)

            await expect(
                result.current.importPasskeys(
                    [await buildPulledWithSecret()],
                    isAborted,
                ),
            ).rejects.toThrow('aborted')

            expect(writeEntry).not.toHaveBeenCalled()
        })

        it('skips and never writes when the key does not produce the backed-up public key', async () => {
            const pulled = await buildPulledWithSecret()
            const other = await buildPulledWithSecret('mallory')
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            const summary = await result.current.importPasskeys([
                { ...pulled, secret: other.secret },
            ])

            expect(summary.skipped).toEqual([
                {
                    credentialId: pulled.payload.credentialId,
                    reason: 'pubkey-mismatch',
                },
            ])
            expect(writeEntry).not.toHaveBeenCalled()
        })

        it('skips a secret that is not a P-256 private key', async () => {
            const pulled = await buildPulledWithSecret()
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            const summary = await result.current.importPasskeys([
                {
                    ...pulled,
                    secret: { ...pulled.secret, privateKey: 'AAAA' },
                },
            ])

            expect(summary.skipped[0]?.reason).toBe('pubkey-mismatch')
            expect(writeEntry).not.toHaveBeenCalled()
        })

        it('zeroes the decoded private key once it is written', async () => {
            const pulled = await buildPulledWithSecret()
            let handed: Uint8Array | undefined
            writeEntry.mockImplementationOnce(
                async (params: { privateKey: Uint8Array }) => {
                    handed = params.privateKey
                    expect(handed.some(byte => byte !== 0)).toBe(true)
                },
            )
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            await result.current.importPasskeys([pulled])

            expect(handed!.every(byte => byte === 0)).toBe(true)
        })
    })

    describe('without a backed-up private key', () => {
        it('re-derives a credential whose public key matches', async () => {
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            const summary = await result.current.importPasskeys([
                await withoutSecret(),
            ])

            expect(summary.imported).toBe(1)
            expect(writeEntry).toHaveBeenCalledTimes(1)
        })

        it('records the local seed link, apart from the PRF root, and the derivation counter', async () => {
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            await result.current.importPasskeys([
                await withoutSecret({ counter: 3 }),
            ])

            expect(writeEntry).toHaveBeenCalledWith(
                expect.objectContaining({
                    derivationKeyId: 'local-seed-id-passkey-main',
                    parentKeyId: undefined,
                    counter: 3,
                    identity: 'alice',
                    prf: null,
                }),
            )
        })

        it('skips and never writes when the derived public key disagrees', async () => {
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            const summary = await result.current.importPasskeys([
                await withoutSecret({ publicKeySpkiDer: 'd3Jvbmc=' }),
            ])

            expect(summary.imported).toBe(0)
            expect(summary.skipped[0]?.reason).toBe('pubkey-mismatch')
            expect(writeEntry).not.toHaveBeenCalled()
        })

        it('skips when the owning seed is not on this device', async () => {
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            const summary = await result.current.importPasskeys([
                await withoutSecret({ seedAddress: 'OTHER' }),
            ])

            expect(summary.skipped[0]?.reason).toBe('seed-missing')
            expect(writeEntry).not.toHaveBeenCalled()
        })

        it('skips when the record carries no derivation inputs either', async () => {
            const { payload } = await buildPulledWithSecret()
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            const summary = await result.current.importPasskeys([
                { payload, secret: null },
            ])

            expect(summary.skipped[0]?.reason).toBe('secret-missing')
            expect(resolveEntropy).not.toHaveBeenCalled()
            expect(writeEntry).not.toHaveBeenCalled()
        })

        it('zeroes the derived private key once it is written', async () => {
            const pulled = await withoutSecret()
            const written: Uint8Array[] = []
            writeEntry.mockImplementationOnce(
                async (params: { privateKey: Uint8Array }) => {
                    written.push(Uint8Array.from(params.privateKey))
                },
            )
            vi.mocked(derivePasskeyCredential).mockClear()
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            await result.current.importPasskeys([pulled])

            const [derived] = await derivedSinceClear()
            expect(written[0]!.some(byte => byte !== 0)).toBe(true)
            expect(derived!.privateKey.every(byte => byte === 0)).toBe(true)
        })

        it('zeroes the derived private key when the public key disagrees', async () => {
            const pulled = await withoutSecret({ publicKeySpkiDer: 'd3Jvbmc=' })
            vi.mocked(derivePasskeyCredential).mockClear()
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            await result.current.importPasskeys([pulled])

            const [derived] = await derivedSinceClear()
            expect(derived!.privateKey.every(byte => byte === 0)).toBe(true)
        })

        it('zeroes the derived private key when the write fails', async () => {
            const pulled = await withoutSecret()
            writeEntry.mockRejectedValueOnce(new Error('keystore unavailable'))
            vi.mocked(derivePasskeyCredential).mockClear()
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            const summary = await result.current.importPasskeys([pulled])

            const [derived] = await derivedSinceClear()
            expect(summary.failed).toHaveLength(1)
            expect(derived!.privateKey.every(byte => byte === 0)).toBe(true)
        })

        it('zeroes the seed entropy when the main-key derivation fails', async () => {
            const pulled = await withoutSecret()
            vi.mocked(derivePasskeyMainKey).mockRejectedValueOnce(
                new Error('kdf unavailable'),
            )
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            const summary = await result.current.importPasskeys([pulled])

            const resolved: ResolvedSeed | null =
                await resolveEntropy.mock.results[0]!.value
            expect(summary.failed).toHaveLength(1)
            expect(resolved!.entropy.every(byte => byte === 0)).toBe(true)
        })

        it('derives the main key once per seed across several credentials', async () => {
            const first = await withoutSecret()
            const second = await withoutSecret({ identity: 'bob' })
            resolveEntropy.mockClear()
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            await result.current.importPasskeys([first, second])

            expect(resolveEntropy).toHaveBeenCalledTimes(1)
        })
    })

    it('does not clobber a credential the device already holds', async () => {
        entryExists.mockReturnValue(true)
        const { result } = renderHook(() =>
            useCloudBackupPasskeyImport('algorand', resolveEntropy),
        )

        const summary = await result.current.importPasskeys([
            await buildPulledWithSecret(),
        ])

        expect(summary.skipped[0]?.reason).toBe('already-present')
        expect(writeEntry).not.toHaveBeenCalled()
    })

    describe('in the browser extension', () => {
        beforeEach(() => {
            engine.isEngine = true
        })

        it('re-derives the credential under its restored seed in the engine', async () => {
            const pulled = await withoutSecret({ counter: 2 })
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            const summary = await result.current.importPasskeys([pulled])

            expect(summary.imported).toBe(1)
            expect(writeEntry).not.toHaveBeenCalled()
            expect(deriveEngineEntry).toHaveBeenCalledWith({
                credentialId: pulled.payload.credentialId,
                origin: 'webauthn.io',
                identity: 'alice',
                counter: 2,
                seedKeyId: 'local-seed-id',
                publicKeySpkiDer: new Uint8Array(
                    Buffer.from(pulled.payload.publicKeySpkiDer, 'base64'),
                ),
                userId: 'dXNlcg==',
                userName: 'alice',
                displayName: 'Alice',
                createdAtMs: 1,
            })
        })

        it('resolves the seed on the chain the latest render names', async () => {
            const { result, rerender } = renderHook(
                ({ chainId }) =>
                    useCloudBackupPasskeyImport(chainId, resolveEntropy),
                { initialProps: { chainId: 'algorand' as ChainId } },
            )
            rerender({ chainId: 'ethereum' })

            await result.current.importPasskeys([await withoutSecret()])

            expect(resolveSeedKeyId).toHaveBeenCalledWith(
                'SEEDADDRESS',
                'ethereum',
            )
        })

        it('re-derives even when the private key was backed up too', async () => {
            const pulled = {
                payload: await buildPayload(),
                secret: (await buildPulledWithSecret('alice')).secret,
            }
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            const summary = await result.current.importPasskeys([pulled])

            expect(summary.imported).toBe(1)
            expect(deriveEngineEntry).toHaveBeenCalledTimes(1)
        })

        it('skips a credential backed up without its derivation inputs', async () => {
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            const summary = await result.current.importPasskeys([
                await buildPulledWithSecret(),
            ])

            expect(summary.skipped[0]?.reason).toBe('underivable')
            expect(deriveEngineEntry).not.toHaveBeenCalled()
        })

        it('skips when the owning seed is not on this device', async () => {
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            const summary = await result.current.importPasskeys([
                await withoutSecret({ seedAddress: 'OTHER' }),
            ])

            expect(summary.skipped[0]?.reason).toBe('seed-missing')
            expect(deriveEngineEntry).not.toHaveBeenCalled()
        })

        it('does not re-derive a credential the engine already holds', async () => {
            engineEntryExists.mockReturnValue(true)
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            const summary = await result.current.importPasskeys([
                await withoutSecret(),
            ])

            expect(summary.skipped[0]?.reason).toBe('already-present')
            expect(resolveSeedKeyId).not.toHaveBeenCalled()
            expect(deriveEngineEntry).not.toHaveBeenCalled()
        })

        it('reports a mismatch when the seed does not reproduce the key', async () => {
            deriveEngineEntry.mockResolvedValue('pubkey-mismatch')
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            const summary = await result.current.importPasskeys([
                await withoutSecret(),
            ])

            expect(summary.imported).toBe(0)
            expect(summary.skipped[0]?.reason).toBe('pubkey-mismatch')
        })

        it('records a failure and carries on when the engine throws', async () => {
            deriveEngineEntry.mockRejectedValueOnce(new Error('vault locked'))
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            const summary = await result.current.importPasskeys([
                await withoutSecret(),
                await withoutSecret({ identity: 'bob' }),
            ])

            expect(summary.failed).toEqual([
                expect.objectContaining({ reason: 'vault locked' }),
            ])
            expect(summary.imported).toBe(1)
        })

        it('finds each seed once and never reads its entropy', async () => {
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            await result.current.importPasskeys([
                await withoutSecret(),
                await withoutSecret({ identity: 'bob' }),
            ])

            expect(resolveSeedKeyId).toHaveBeenCalledTimes(1)
            expect(resolveSeedKeyId).toHaveBeenCalledWith(
                'SEEDADDRESS',
                'algorand',
            )
            expect(resolveEntropy).not.toHaveBeenCalled()
        })
    })

    describe('publishing to the iOS identity store', () => {
        it('refreshes the identities once a credential is written', async () => {
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            await result.current.importPasskeys([
                await buildPulledWithSecret('carol'),
                await buildPulledWithSecret('dave'),
            ])

            expect(refreshIdentities).toHaveBeenCalledTimes(1)
        })

        it('does not refresh when nothing was written', async () => {
            entryExists.mockReturnValue(true)
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            await result.current.importPasskeys([await buildPulledWithSecret()])

            expect(refreshIdentities).not.toHaveBeenCalled()
        })

        it('still reports the import when the refresh fails', async () => {
            refreshIdentities.mockRejectedValue(
                new Error('ASCredentialIdentityStoreErrorDomain error 1'),
            )
            const { result } = renderHook(() =>
                useCloudBackupPasskeyImport('algorand', resolveEntropy),
            )

            const summary = await result.current.importPasskeys([
                await buildPulledWithSecret(),
            ])

            expect(summary.imported).toBe(1)
        })
    })
})

describe('restorePasskeyPrfRoots', () => {
    /** As restore wrote it while its wallet was not on the device. */
    const awaitingRecord = (prf: Record<string, unknown> = {}) => ({
        id: 'cred-1',
        type: 'hd-derived-p256',
        metadata: {
            origin: 'webauthn.io',
            userHandle: 'dXNlcg==',
            scheme: 'none',
            prf: {
                scheme: 'pbkdf2-p256',
                userHandle: 'dXNlcg==',
                seedAddress: 'SEEDADDRESS',
                ...prf,
            },
        },
    })

    beforeEach(() => {
        engine.isEngine = false
        candidateKeys.mockReset().mockResolvedValue([awaitingRecord()])
        restorePrfRoot.mockClear()
        readStoredKey
            .mockReset()
            .mockImplementation(async () => new Uint8Array(32).fill(5))
        disposeReader.mockClear()
        resolveSeedKeyId.mockClear()
        isSeedOfScheme.mockReset().mockReturnValue(true)
        ensureMainKey
            .mockReset()
            .mockImplementation(async seedKeyId => `${seedKeyId}-passkey-main`)
    })

    it('points a credential restored before its wallet at the main key of that wallet', async () => {
        await restorePasskeyPrfRoots('algorand')

        expect(restorePrfRoot).toHaveBeenCalledExactlyOnceWith(
            awaitingRecord(),
            expect.any(Uint8Array),
            'local-seed-id-passkey-main',
        )
        expect(disposeReader).toHaveBeenCalledOnce()
    })

    it('points one rooted in an account root at that seed and mints nothing', async () => {
        candidateKeys.mockResolvedValue([awaitingRecord({ scheme: 'bip39' })])

        await restorePasskeyPrfRoots('algorand')

        expect(ensureMainKey).not.toHaveBeenCalled()
        expect(restorePrfRoot.mock.calls[0][2]).toBe('local-seed-id')
    })

    it('zeroes the private key it read once the record is written', async () => {
        await restorePasskeyPrfRoots('algorand')

        expect(restorePrfRoot.mock.calls[0][1]).toEqual(new Uint8Array(32))
    })

    it('leaves a credential whose wallet is still not here, without reading its key', async () => {
        resolveSeedKeyId.mockResolvedValueOnce(null)

        await restorePasskeyPrfRoots('algorand')

        expect(readStoredKey).not.toHaveBeenCalled()
        expect(restorePrfRoot).not.toHaveBeenCalled()
    })

    it.each([
        ['has a PRF root', { scheme: 'pbkdf2-p256' }],
        ['is keyed by another handle here', { userHandle: 'alice' }],
        ['was backed up without its PRF inputs', { prf: undefined }],
    ])('never touches a credential that %s', async (_, metadata) => {
        const record = awaitingRecord()
        candidateKeys.mockResolvedValue([
            { ...record, metadata: { ...record.metadata, ...metadata } },
        ])

        await restorePasskeyPrfRoots('algorand')

        expect(resolveSeedKeyId).not.toHaveBeenCalled()
        expect(ensureMainKey).not.toHaveBeenCalled()
        expect(restorePrfRoot).not.toHaveBeenCalled()
    })

    it('carries on with the next credential when one cannot be written', async () => {
        candidateKeys.mockResolvedValue([
            awaitingRecord(),
            { ...awaitingRecord(), id: 'cred-2' },
        ])
        restorePrfRoot.mockRejectedValueOnce(new Error('locked'))

        await restorePasskeyPrfRoots('algorand')

        expect(restorePrfRoot).toHaveBeenCalledTimes(2)
    })
})
