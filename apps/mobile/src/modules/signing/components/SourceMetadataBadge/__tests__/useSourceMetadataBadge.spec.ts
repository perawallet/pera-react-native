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

import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import {
    useProjectByUrlQuery,
    type PeraProject,
    type UseProjectByUrlQueryResult,
} from '@perawallet/wallet-core-projects'
import { useSiteSafetyQuery } from '@perawallet/wallet-core-site-safety'
import {
    useSigningRequest,
    type SignRequest,
} from '@perawallet/wallet-core-signing'
import { useSourceMetadataBadge } from '../useSourceMetadataBadge'

// Keep the real `resolveDisplayableVerificationTier` so the actual trust logic
// runs; only the network lookup is stubbed.
vi.mock('@perawallet/wallet-core-projects', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-projects')
    >()),
    useProjectByUrlQuery: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-signing', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-signing')
    >()),
    useSigningRequest: vi.fn(() => ({ currentRequest: undefined })),
}))

const verifiedTinyman: PeraProject = {
    name: 'Tinyman',
    url: 'https://tinyman.org',
    verificationTier: 'verified',
    chains: [],
}

// Only `data` is read by the hook; the rest of TanStack's UseQueryResult union
// isn't worth constructing.
const stubProjectQuery = (project: PeraProject) =>
    vi.mocked(useProjectByUrlQuery).mockReturnValue({
        data: project,
    } as unknown as UseProjectByUrlQueryResult)

describe('useSourceMetadataBadge — verified-badge gating', () => {
    it('suppresses the verified badge for a WalletConnect request (no verifiedOrigin), even when the peer URL resolves to a verified project', () => {
        stubProjectQuery(verifiedTinyman)

        const { result } = renderHook(() =>
            useSourceMetadataBadge({
                name: 'Free Airdrop',
                url: 'https://tinyman.org',
            }),
        )

        expect(result.current.verificationTier).toBeUndefined()
    })

    it('shows the verified badge for a webview request whose verifiedOrigin host-matches', () => {
        stubProjectQuery(verifiedTinyman)

        const { result } = renderHook(() =>
            useSourceMetadataBadge(
                { url: 'https://tinyman.org' },
                'https://tinyman.org',
            ),
        )

        expect(result.current.verificationTier).toBe('verified')
    })

    it('always surfaces a suspicious badge, even for a WalletConnect request', () => {
        stubProjectQuery({ ...verifiedTinyman, verificationTier: 'suspicious' })

        const { result } = renderHook(() =>
            useSourceMetadataBadge({ url: 'https://tinyman.org' }),
        )

        expect(result.current.verificationTier).toBe('suspicious')
    })
})

describe('useSourceMetadataBadge — name that repeats the site', () => {
    beforeEach(() => {
        stubProjectQuery(verifiedTinyman)
    })

    it.each([
        ['the host', 'app.uniswap.org'],
        ['the url with its scheme', 'https://app.uniswap.org'],
        ['the host with a trailing slash', 'app.uniswap.org/'],
        ['the host in another case', 'App.Uniswap.org'],
    ])('hides a name that is %s, leaving the url once', (_label, name) => {
        const { result } = renderHook(() =>
            useSourceMetadataBadge({ name, url: 'https://app.uniswap.org' }),
        )

        expect(result.current.isNameShown).toBe(false)
        expect(result.current.displayName).toBe(name)
        expect(result.current.url).toBe('app.uniswap.org')
    })

    it('keeps a name that differs from the site', () => {
        const { result } = renderHook(() =>
            useSourceMetadataBadge({
                name: 'Uniswap',
                url: 'https://app.uniswap.org',
            }),
        )

        expect(result.current.displayName).toBe('Uniswap')
        expect(result.current.isNameShown).toBe(true)
    })

    it('drops the direction controls a name uses to read backwards', () => {
        const { result } = renderHook(() =>
            useSourceMetadataBadge({
                name: '\u202Egro.namynit\u202C  Tinyman',
                url: 'https://evil.example',
            }),
        )

        expect(result.current.displayName).toBe('gro.namynit Tinyman')
    })
})

describe('useSourceMetadataBadge — icon', () => {
    const LOGO = 'https://cdn.example/tinyman.png'

    beforeEach(() => {
        stubProjectQuery({ ...verifiedTinyman, logoPng: LOGO })
    })

    it('prefers a raster https icon the dApp sends', () => {
        const { result } = renderHook(() =>
            useSourceMetadataBadge({
                url: 'https://tinyman.org',
                icons: [
                    'https://tinyman.org/logo.svg',
                    'https://tinyman.org/logo.png',
                ],
            }),
        )

        expect(result.current.displayIcon).toBe('https://tinyman.org/logo.png')
    })

    it('skips icons that are not https and falls back to the project logo', () => {
        const { result } = renderHook(() =>
            useSourceMetadataBadge({
                url: 'https://tinyman.org',
                icons: [
                    'http://tinyman.org/logo.png',
                    'data:image/png;base64,AA',
                ],
            }),
        )

        expect(result.current.displayIcon).toBe(LOGO)
    })
})

describe('useSourceMetadataBadge — request chain', () => {
    afterEach(() => {
        vi.mocked(useSigningRequest).mockReturnValue({
            currentRequest: undefined,
        } as unknown as ReturnType<typeof useSigningRequest>)
    })

    it("looks the project up on the request's own network", () => {
        stubProjectQuery(verifiedTinyman)
        const ethScope = { chainId: 'ethereum', networkId: 'sepolia' }
        vi.mocked(useSigningRequest).mockReturnValue({
            currentRequest: {
                id: 'req-1',
                type: 'transactions',
                transport: 'callback',
                txs: [{ scope: ethScope, payload: {} }],
            } as unknown as SignRequest,
        } as unknown as ReturnType<typeof useSigningRequest>)

        renderHook(() =>
            useSourceMetadataBadge({ url: 'https://app.uniswap.org' }),
        )

        expect(useProjectByUrlQuery).toHaveBeenLastCalledWith({
            scope: ethScope,
            url: 'https://app.uniswap.org',
            isEnabled: true,
        })
    })
})

describe('useSourceMetadataBadge — observed origin vs claimed site', () => {
    beforeEach(() => {
        stubProjectQuery(verifiedTinyman)
    })

    it('names the observed origin when it differs from the claimed url', () => {
        const { result } = renderHook(() =>
            useSourceMetadataBadge(
                { name: 'Tinyman', url: 'https://tinyman.org' },
                'https://evil.example',
            ),
        )

        expect(result.current.requestOriginLabel).toBe(
            'dapp.approval.request_origin',
        )
        expect(result.current.verificationTier).toBeUndefined()
    })

    it('stays quiet when the observed origin matches, ignoring a path', () => {
        const { result } = renderHook(() =>
            useSourceMetadataBadge(
                { url: 'https://tinyman.org/swap' },
                'https://tinyman.org',
            ),
        )

        expect(result.current.requestOriginLabel).toBeUndefined()
    })

    it('stays quiet when the observed value is a same-site page url', () => {
        const { result } = renderHook(() =>
            useSourceMetadataBadge(
                { url: 'https://tinyman.org' },
                'https://tinyman.org/swap?from=ALGO',
            ),
        )

        expect(result.current.requestOriginLabel).toBeUndefined()
    })

    it('stays quiet when nothing was observed', () => {
        const { result } = renderHook(() =>
            useSourceMetadataBadge({ url: 'https://tinyman.org' }),
        )

        expect(result.current.requestOriginLabel).toBeUndefined()
    })

    it('neither verifies nor flags a site that could not be checked', () => {
        stubProjectQuery(verifiedTinyman)
        vi.mocked(useSiteSafetyQuery).mockReturnValueOnce({
            verdict: { kind: 'unchecked', host: 'tinyman.org' },
            isChecking: false,
        })

        const { result } = renderHook(() =>
            useSourceMetadataBadge(
                { url: 'https://tinyman.org' },
                'https://tinyman.org',
            ),
        )

        expect(result.current.verificationTier).toBeUndefined()
    })

    describe('with a site warning', () => {
        beforeEach(() => {
            vi.mocked(useSiteSafetyQuery).mockReturnValue({
                verdict: {
                    kind: 'blocked',
                    host: 'tinyman.org',
                    reason: 'phishing-list',
                },
                isChecking: false,
            })
        })

        afterEach(() => {
            vi.mocked(useSiteSafetyQuery).mockReturnValue({
                verdict: { kind: 'clear' },
                isChecking: false,
            })
        })

        it('shows suspicious even where the registry would verify the site', () => {
            stubProjectQuery(verifiedTinyman)

            const { result } = renderHook(() =>
                useSourceMetadataBadge(
                    { url: 'https://tinyman.org' },
                    'https://tinyman.org',
                ),
            )

            expect(result.current.verificationTier).toBe('suspicious')
        })

        it("checks the request's urls with Verify's verdict", () => {
            stubProjectQuery(verifiedTinyman)

            renderHook(() =>
                useSourceMetadataBadge(
                    {
                        url: 'https://tinyman.org',
                        verification: {
                            status: 'scam',
                            verifiedOrigin: 'https://attested.example',
                        },
                    },
                    'https://observed.example',
                ),
            )

            expect(useSiteSafetyQuery).toHaveBeenLastCalledWith({
                urls: [
                    'https://observed.example',
                    'https://attested.example',
                    'https://tinyman.org',
                ],
                isFlaggedByWalletConnectVerify: true,
                isEnabled: true,
            })
        })
    })
})
