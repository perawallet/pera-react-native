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

import { renderHook, act } from '@testing-library/react'
import * as Clipboard from 'expo-clipboard'
import { useRoute } from '@react-navigation/native'
import { mnemonicFromSeed } from 'algosdk'
import {
    consumePendingImportMnemonic,
    DuplicateAccountError,
    setPendingImportMnemonic,
    useFindAlternateImportKinds,
    useImportAccount,
} from '@perawallet/wallet-core-accounts'
import { useMarkMnemonicBackupComplete } from '@perawallet/wallet-core-backup'
import { InvalidMnemonicError } from '@perawallet/wallet-core-kms'
import { logger } from '@perawallet/wallet-core-shared'
import { isMasterKeyReadError } from '@perawallet/wallet-extension-provider'
import { useImportAccountScreen } from '../useImportAccountScreen'
import { vi, describe, it, expect, beforeEach } from 'vitest'
import { capabilityState } from '@test-utils/capability-mock'

const mockErrorToast = vi.fn()
const mockReplace = vi.fn()
const mockPush = vi.fn()
const mockGoBack = vi.fn()
const mockImportAccount = vi.fn()
const mockMarkBackupComplete = vi.fn()
const mockFindAlternateImportKinds = vi.fn()

const QUANTUM_ACCOUNT = {
    id: 'quantum-1',
    custody: { kind: 'local', seed: 'quantum' },
    chains: { algorand: { address: 'QUANTUMADDRESS' } },
}
const ALGO25_ACCOUNT = {
    id: 'algo25-1',
    custody: { kind: 'local', seed: null },
    chains: { algorand: { address: 'ALGO25ADDRESS' } },
}

vi.mock('@hooks/useCapability', async () =>
    (await import('@test-utils/capability-mock')).capabilityHookMock(),
)

const setQuantumEnabled = (isEnabled: boolean): void => {
    capabilityState.reset()
    if (!isEnabled) {
        capabilityState.turnOff('quantumAccounts')
    }
}

vi.mock('react-native', () => ({
    Keyboard: {
        addListener: vi.fn(() => ({
            remove: vi.fn(),
        })),
        dismiss: vi.fn(),
    },
    Platform: {
        OS: 'ios',
    },
}))

vi.mock('@react-navigation/native', () => ({
    useRoute: vi.fn(() => ({
        params: { accountType: 'bip39' },
    })),
}))

vi.mock('@hooks/useAppNavigation', () => ({
    useAppNavigation: vi.fn(() => ({
        replace: mockReplace,
        push: mockPush,
        goBack: mockGoBack,
    })),
}))

const mockFunnel = vi.hoisted(() => ({
    started: vi.fn(),
    failed: vi.fn(),
    added: vi.fn(),
}))
vi.mock('@utils/accountFunnel', () => ({
    accountFunnel: mockFunnel,
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    getAllAccounts: () => [],
    DuplicateAccountError: class DuplicateAccountError extends Error {},
    useImportAccount: vi.fn(),
    useFindAlternateImportKinds: vi.fn(),
    consumePendingImportMnemonic: vi.fn(),
    setPendingImportMnemonic: vi.fn(),
    localKeyKindOf: vi.fn((_chainId: string, seed: string) => ({
        seed,
        signingScheme:
            seed === 'quantum'
                ? { curve: null, algorithm: 'falcon-1024', derivation: null }
                : {
                      curve: 'ed25519',
                      algorithm: 'eddsa',
                      derivation: 'bip32-ed25519',
                  },
        mnemonicWordCounts: [seed === 'bip39' ? 24 : 25],
    })),
}))

vi.mock('@perawallet/wallet-core-backup', () => ({
    useMarkMnemonicBackupComplete: vi.fn(),
    secureBackupRecoveryWordCount: () => 12,
}))

// The rest of the package must survive: the design-system imports reach
// modules that extend its AppError.
vi.mock('@perawallet/wallet-core-shared', async importOriginal => ({
    ...(await importOriginal<Record<string, unknown>>()),
    deferToNextCycle: (fn?: () => unknown) => (fn ? fn() : Promise.resolve()),
    logger: {
        error: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        debug: vi.fn(),
    },
}))

const { MOCK_WORDLIST } = vi.hoisted(() => ({
    MOCK_WORDLIST: [
        'abandon',
        'ability',
        'able',
        'about',
        'above',
        'absent',
        'absorb',
        'abstract',
        'absurd',
        'abuse',
        'zoo',
        // Real BIP39 words backing the seed-derived mnemonic used by the
        // wordlist-gating tests below (mnemonicFromSeed(fill(7))).
        'thought',
        'bright',
        'logic',
        'idea',
        'asthma',
        'scrub',
        'deal',
        'alpha',
        'crisp',
    ],
}))

vi.mock('@perawallet/wallet-core-kms', () => ({
    InvalidMnemonicError: class InvalidMnemonicError extends Error {},
    MNEMONIC_WORDLIST: MOCK_WORDLIST,
    // Same contract as the real codec, over the mocked wordlist: null when
    // any word is unknown, indices otherwise.
    mnemonicWordsToIndices: (words: string[]) => {
        const out = new Uint16Array(words.length)
        for (let i = 0; i < words.length; i++) {
            const index = MOCK_WORDLIST.indexOf(words[i])
            if (index < 0) return null
            out[i] = index
        }
        return out
    },
    zeroBytes: (...buffers: Array<Uint16Array | null>) =>
        buffers.forEach(buffer => buffer?.fill(0)),
}))

vi.mock('@hooks/useToast', () => ({
    useToast: vi.fn(() => ({
        errorToast: mockErrorToast,
    })),
}))

vi.mock('@hooks/useLanguage', () => ({
    useLanguage: vi.fn(() => ({
        t: (key: string) => key,
    })),
}))

const mockReadScannedRecoveryPhrase = vi.fn()
vi.mock('../../../hooks/useScannedRecoveryPhrase', () => ({
    useScannedRecoveryPhrase: () => ({
        readScannedRecoveryPhrase: mockReadScannedRecoveryPhrase,
    }),
}))

const { mockRequestBottomSheet } = vi.hoisted(() => ({
    mockRequestBottomSheet: vi.fn(),
}))

const { mockHandoff } = vi.hoisted(() => ({
    mockHandoff: { shouldHandOff: false, openTab: vi.fn() },
}))

vi.mock('@hooks/useTabHandoff', () => ({
    useTabHandoff: () => mockHandoff,
}))

vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheet: () => ({
        request: mockRequestBottomSheet,
        requestByType: vi.fn(),
        dismiss: vi.fn(),
        dismissAll: vi.fn(),
    }),
}))

describe('useImportAccountScreen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        vi.mocked(isMasterKeyReadError).mockReturnValue(false)
        mockHandoff.shouldHandOff = false
        // Re-establish the default route params so a per-test override (e.g.
        // prefilledMnemonic) can't leak into the next test.
        vi.mocked(useRoute).mockReturnValue({
            params: { accountType: 'bip39' },
        } as never)
        vi.mocked(useImportAccount).mockReturnValue(mockImportAccount)
        vi.mocked(useFindAlternateImportKinds).mockReturnValue(
            mockFindAlternateImportKinds,
        )
        mockFindAlternateImportKinds.mockResolvedValue([])
        setQuantumEnabled(true)
        vi.mocked(useMarkMnemonicBackupComplete).mockReturnValue(
            mockMarkBackupComplete,
        )
        // Default: nothing pending, so the screen starts with empty word slots.
        vi.mocked(consumePendingImportMnemonic).mockReturnValue(null)
        mockRequestBottomSheet.mockResolvedValue(undefined)
    })

    it('initializes with empty words', () => {
        const { result } = renderHook(() => useImportAccountScreen())
        expect(result.current.words).toHaveLength(24)
        expect(result.current.words.every(w => w === '')).toBe(true)
    })

    it('pre-fills the passphrase words on mount from the pending-import store', () => {
        // 'abandon' (not 'word') so canImport, now gated on wordlist
        // membership, is genuinely true rather than incidentally passing.
        const mnemonic = new Array(24).fill('abandon').join(' ')
        vi.mocked(consumePendingImportMnemonic).mockReturnValue(mnemonic)

        const { result } = renderHook(() => useImportAccountScreen())

        expect(consumePendingImportMnemonic).toHaveBeenCalledTimes(1)
        expect(result.current.words.every(w => w === 'abandon')).toBe(true)
        expect(result.current.canImport).toBe(true)
    })

    describe('opened for a 12-word seed', () => {
        beforeEach(() => {
            vi.mocked(useRoute).mockReturnValue({
                params: { accountType: 'bip39', wordCount: 12 },
            } as never)
        })

        it('offers 12 slots', () => {
            const { result } = renderHook(() => useImportAccountScreen())

            expect(result.current.mnemonicLength).toBe(12)
            expect(result.current.words).toHaveLength(12)
        })

        it('warns that an Algorand Secure Backup key is not a wallet phrase', () => {
            const { result } = renderHook(() => useImportAccountScreen())

            expect(result.current.infoNoteKey).toBe(
                'onboarding.import_account.twelve_word_info_note',
            )
        })

        it('fills every slot when 12 words are pasted, and can then import', () => {
            const { result } = renderHook(() => useImportAccountScreen())

            act(() => {
                result.current.updateWord(
                    new Array(12).fill('abandon').join(' '),
                    3,
                )
            })

            expect(result.current.words.every(w => w === 'abandon')).toBe(true)
            expect(result.current.canImport).toBe(true)
        })

        it('pre-fills the 12 slots from a scanned phrase', () => {
            vi.mocked(consumePendingImportMnemonic).mockReturnValue(
                new Array(12).fill('abandon').join(' '),
            )

            const { result } = renderHook(() => useImportAccountScreen())

            expect(result.current.words.every(w => w === 'abandon')).toBe(true)
        })

        it('rejects a 24-word paste as too many words', () => {
            const { result } = renderHook(() => useImportAccountScreen())

            act(() => {
                result.current.updateWord(
                    new Array(24).fill('abandon').join(' '),
                    0,
                )
            })

            expect(result.current.words.every(w => w === '')).toBe(true)
        })
    })

    it('updates a single word at a specific index', () => {
        const { result } = renderHook(() => useImportAccountScreen())

        act(() => {
            result.current.updateWord('apple', 5)
        })

        expect(result.current.words[5]).toBe('apple')
    })

    it('fills all slots when a full mnemonic is pasted into any slot', () => {
        const { result } = renderHook(() => useImportAccountScreen())
        const mnemonic = new Array(24).fill('word').join(' ')

        act(() => {
            result.current.updateWord(mnemonic, 5)
        })

        expect(result.current.words.every(w => w === 'word')).toBe(true)
    })

    it('fills sequential slots when a partial mnemonic is pasted into any slot and fits', () => {
        const { result } = renderHook(() => useImportAccountScreen())
        const mnemonic = 'word1 word2 word3'

        act(() => {
            result.current.updateWord(mnemonic, 20)
        })

        expect(result.current.words[20]).toBe('word1')
        expect(result.current.words[21]).toBe('word2')
        expect(result.current.words[22]).toBe('word3')
        expect(result.current.words[23]).toBe('')
    })

    it('shows insufficient slots toast if partial mnemonic does not fit in remaining slots', () => {
        const { result } = renderHook(() => useImportAccountScreen())
        const mnemonic = 'word1 word2 word3'

        act(() => {
            result.current.updateWord(mnemonic, 22)
        })

        expect(mockErrorToast).toHaveBeenCalledWith(
            'onboarding.import_account.insufficient_slots_title',
            'onboarding.import_account.insufficient_slots_body',
        )
        expect(result.current.words[22]).toBe('')
    })

    it('shows a toast and does not update words if too many words are pasted', () => {
        const { result } = renderHook(() => useImportAccountScreen())
        const mnemonic = new Array(25).fill('word').join(' ')

        act(() => {
            result.current.updateWord(mnemonic, 0)
        })

        expect(mockErrorToast).toHaveBeenCalledWith(
            'onboarding.import_account.invalid_mnemonic_title',
            'onboarding.import_account.invalid_mnemonic_body',
        )
        expect(result.current.words[0]).toBe('')
    })

    it('fills all slots when a newline-separated full mnemonic is pasted', () => {
        const { result } = renderHook(() => useImportAccountScreen())
        const mnemonic = new Array(24).fill('word').join('\n')

        act(() => {
            result.current.updateWord(mnemonic, 0)
        })

        expect(result.current.words.every(w => w === 'word')).toBe(true)
    })

    it('fills all slots when a mnemonic with extra newlines is pasted', () => {
        const { result } = renderHook(() => useImportAccountScreen())
        const mnemonic = new Array(24).fill('word').join('\n\n')

        act(() => {
            result.current.updateWord(mnemonic, 0)
        })

        expect(result.current.words.every(w => w === 'word')).toBe(true)
    })

    it('fills all slots when a mnemonic with mixed whitespace is pasted', () => {
        const { result } = renderHook(() => useImportAccountScreen())
        const words = new Array(24).fill('word')
        // Join with a mix of spaces, newlines, double newlines, and \r\n
        const mnemonic = [
            words.slice(0, 3).join('\n'),
            words.slice(3, 6).join('\n\n'),
            words.slice(6, 10).join('\r\n'),
            words.slice(10, 24).join(' '),
        ].join('\n')

        act(() => {
            result.current.updateWord(mnemonic, 0)
        })

        expect(result.current.words.every(w => w === 'word')).toBe(true)
    })

    it('treats spaces at the end of a single word as a single word update', () => {
        const { result } = renderHook(() => useImportAccountScreen())

        act(() => {
            result.current.updateWord('apple ', 0)
        })

        expect(result.current.words[0]).toBe('apple')
        expect(result.current.words[1]).toBe('')
    })

    it.each([
        [false, true, 0],
        [true, false, 1],
    ])(
        'scanning from support options with hand-off %s opens the scanner: %s',
        async (shouldHandOff, isScannerVisible, tabOpens) => {
            mockHandoff.shouldHandOff = shouldHandOff
            mockRequestBottomSheet.mockResolvedValueOnce('scan')
            const { result } = renderHook(() => useImportAccountScreen())

            await act(async () => {
                result.current.handleOpenSupportOptions()
            })

            expect(result.current.isQRScannerVisible).toBe(isScannerVisible)
            expect(mockHandoff.openTab).toHaveBeenCalledTimes(tabOpens)
        },
    )

    describe('a scanned recovery phrase', () => {
        const phrase = (count: number, seed: 'bip39' | null) => ({
            seed,
            wordCount: count,
            mnemonic: new Array(count).fill('abandon').join(' '),
        })

        it('fills the entry in place when it has the entry length', async () => {
            mockReadScannedRecoveryPhrase.mockReturnValue(phrase(24, 'bip39'))
            mockRequestBottomSheet.mockResolvedValueOnce('scan')
            const { result } = renderHook(() => useImportAccountScreen())
            await act(async () => {
                result.current.handleOpenSupportOptions()
            })
            expect(result.current.isQRScannerVisible).toBe(true)

            act(() => {
                result.current.handleQRScannerSuccess('scanned')
            })

            expect(mockReadScannedRecoveryPhrase).toHaveBeenCalledWith(
                'scanned',
            )
            expect(result.current.words.every(w => w === 'abandon')).toBe(true)
            expect(result.current.isQRScannerVisible).toBe(false)
            expect(mockReplace).not.toHaveBeenCalled()
            expect(setPendingImportMnemonic).not.toHaveBeenCalled()
        })

        it('keeps the entry when 25 words arrive on the quantum entry', () => {
            vi.mocked(useRoute).mockReturnValue({
                params: { accountType: 'quantum', wordCount: 25 },
            } as never)
            mockReadScannedRecoveryPhrase.mockReturnValue(phrase(25, null))
            const { result } = renderHook(() => useImportAccountScreen())

            act(() => {
                result.current.handleQRScannerSuccess('scanned')
            })

            expect(result.current.words).toHaveLength(25)
            expect(result.current.words.every(w => w === 'abandon')).toBe(true)
            expect(mockReplace).not.toHaveBeenCalled()
        })

        it("reopens the entry for the phrase's own kind through the pending store when the length differs", () => {
            const scanned = phrase(12, 'bip39')
            mockReadScannedRecoveryPhrase.mockReturnValue(scanned)
            const { result } = renderHook(() => useImportAccountScreen())

            act(() => {
                result.current.handleQRScannerSuccess('scanned')
            })

            expect(setPendingImportMnemonic).toHaveBeenCalledWith(
                scanned.mnemonic,
            )
            expect(mockReplace).toHaveBeenCalledWith('ImportAccount', {
                accountType: 'bip39',
                wordCount: 12,
            })
            expect(mockReplace).not.toHaveBeenCalledWith(
                'ImportAccount',
                expect.objectContaining({ mnemonic: expect.anything() }),
            )
        })

        it('changes nothing when the scan is refused', () => {
            mockReadScannedRecoveryPhrase.mockReturnValue(undefined)
            const { result } = renderHook(() => useImportAccountScreen())

            act(() => {
                result.current.handleQRScannerSuccess('scanned')
            })

            expect(result.current.words.every(w => w === '')).toBe(true)
            expect(mockReplace).not.toHaveBeenCalled()
            expect(setPendingImportMnemonic).not.toHaveBeenCalled()
        })
    })

    describe('suggestions', () => {
        it('returns empty suggestions when no prefix is typed', () => {
            const { result } = renderHook(() => useImportAccountScreen())

            expect(result.current.suggestions).toEqual([])
        })

        it('returns matching suggestions based on typed prefix', () => {
            const { result } = renderHook(() => useImportAccountScreen())

            act(() => {
                result.current.updateWord('ab', 0)
                result.current.setFocused(0)
            })

            expect(result.current.suggestions).toEqual([
                'abandon',
                'ability',
                'able',
                'about',
            ])
        })

        it('returns empty suggestions when word exactly matches a BIP39 word and is the only match', () => {
            const { result } = renderHook(() => useImportAccountScreen())

            act(() => {
                result.current.updateWord('zoo', 0)
                result.current.setFocused(0)
            })

            expect(result.current.suggestions).toEqual([])
        })

        it('limits suggestions to 4', () => {
            const { result } = renderHook(() => useImportAccountScreen())

            act(() => {
                result.current.updateWord('ab', 0)
                result.current.setFocused(0)
            })

            expect(result.current.suggestions.length).toBeLessThanOrEqual(4)
        })

        it('returns suggestions for the focused word only', () => {
            const { result } = renderHook(() => useImportAccountScreen())

            act(() => {
                result.current.updateWord('ab', 0)
                result.current.updateWord('zo', 1)
                result.current.setFocused(1)
            })

            expect(result.current.suggestions).toEqual(['zoo'])
        })
    })

    describe('handleSelectSuggestion', () => {
        it('fills the focused word with the selected suggestion', () => {
            const { result } = renderHook(() => useImportAccountScreen())

            act(() => {
                result.current.setFocused(5)
            })

            act(() => {
                result.current.handleSelectSuggestion('abandon')
            })

            expect(result.current.words[5]).toBe('abandon')
        })

        it('advances focused index to the next input after selection', () => {
            const { result } = renderHook(() => useImportAccountScreen())

            act(() => {
                result.current.setFocused(5)
            })

            act(() => {
                result.current.handleSelectSuggestion('abandon')
            })

            expect(result.current.focused).toBe(6)
        })

        it('does not advance past the last word index', () => {
            const { result } = renderHook(() => useImportAccountScreen())

            act(() => {
                result.current.setFocused(23)
            })

            act(() => {
                result.current.handleSelectSuggestion('abandon')
            })

            expect(result.current.words[23]).toBe('abandon')
            expect(result.current.focused).toBe(23)
        })
    })

    describe('handleWordChange', () => {
        it('uses clipboard content when paste is detected and clipboard has more words', async () => {
            const { result } = renderHook(() => useImportAccountScreen())

            vi.mocked(Clipboard.getStringAsync).mockResolvedValue(
                'help inhale music device trap calm',
            )

            await act(async () => {
                await result.current.handleWordChange(
                    'helpinhale music device trap calm',
                    0,
                )
            })

            expect(result.current.words[0]).toBe('help')
            expect(result.current.words[1]).toBe('inhale')
            expect(result.current.words[2]).toBe('music')
            expect(result.current.words[3]).toBe('device')
            expect(result.current.words[4]).toBe('trap')
            expect(result.current.words[5]).toBe('calm')
        })

        it('falls back to received text when clipboard has same number of words', async () => {
            const { result } = renderHook(() => useImportAccountScreen())

            vi.mocked(Clipboard.getStringAsync).mockResolvedValue(
                'apple banana cherry',
            )

            await act(async () => {
                await result.current.handleWordChange('apple banana cherry', 0)
            })

            expect(result.current.words[0]).toBe('apple')
            expect(result.current.words[1]).toBe('banana')
            expect(result.current.words[2]).toBe('cherry')
        })

        it('does not read clipboard for single character changes (typing)', async () => {
            const { result } = renderHook(() => useImportAccountScreen())

            act(() => {
                result.current.updateWord('appl', 0)
            })

            await act(async () => {
                await result.current.handleWordChange('apple', 0)
            })

            expect(Clipboard.getStringAsync).not.toHaveBeenCalled()
            expect(result.current.words[0]).toBe('apple')
        })

        it('falls back to received text when clipboard read fails', async () => {
            const { result } = renderHook(() => useImportAccountScreen())

            vi.mocked(Clipboard.getStringAsync).mockRejectedValue(
                new Error('Permission denied'),
            )

            await act(async () => {
                await result.current.handleWordChange('helpinhale music', 0)
            })

            expect(result.current.words[0]).toBe('helpinhale')
            expect(result.current.words[1]).toBe('music')
        })

        it('uses clipboard for full 24-word mnemonic paste with newline corruption', async () => {
            const { result } = renderHook(() => useImportAccountScreen())
            const fullMnemonic = new Array(24).fill('word').join(' ')

            vi.mocked(Clipboard.getStringAsync).mockResolvedValue(fullMnemonic)

            const mangledText =
                'wordword ' + new Array(22).fill('word').join(' ')

            await act(async () => {
                await result.current.handleWordChange(mangledText, 0)
            })

            expect(result.current.words.every(w => w === 'word')).toBe(true)
        })

        it('uses clipboard when clipboard has newline-separated words with extra newlines', async () => {
            const { result } = renderHook(() => useImportAccountScreen())

            vi.mocked(Clipboard.getStringAsync).mockResolvedValue(
                'help\n\ninhale\n\nmusic\n\ndevice\n\ntrap\n\ncalm',
            )

            await act(async () => {
                await result.current.handleWordChange(
                    'helpinhale music device trap calm',
                    0,
                )
            })

            expect(result.current.words[0]).toBe('help')
            expect(result.current.words[1]).toBe('inhale')
            expect(result.current.words[2]).toBe('music')
            expect(result.current.words[3]).toBe('device')
            expect(result.current.words[4]).toBe('trap')
            expect(result.current.words[5]).toBe('calm')
        })
    })

    describe('handleImportAccount', () => {
        it('navigates to SearchAccounts in import mode for HD imports without marking backup complete', async () => {
            mockImportAccount.mockResolvedValue({
                kind: 'hd',
                walletKeyId: 'WALLET1',
            })

            const { result } = renderHook(() => useImportAccountScreen())

            act(() => {
                result.current.updateWord(
                    new Array(24).fill('abandon').join(' '),
                    0,
                )
            })

            await act(async () => {
                result.current.handleImportAccount()
                // Allow deferred microtask + promise chain to resolve
                await new Promise(resolve => setTimeout(resolve, 0))
            })

            expect(mockImportAccount).toHaveBeenCalled()
            expect(mockReplace).toHaveBeenCalledWith('SearchAccounts', {
                mode: 'import',
                walletKeyId: 'WALLET1',
            })
            // markBackupComplete is NOT called yet — the user hasn't committed addresses.
            expect(mockMarkBackupComplete).not.toHaveBeenCalled()
        })

        it('tells the user to check the words and their order when the passphrase is not valid', async () => {
            const error = new InvalidMnemonicError('BIP39', 'checksum')
            mockImportAccount.mockRejectedValue(error)

            const { result } = renderHook(() => useImportAccountScreen())

            act(() => {
                result.current.updateWord(
                    new Array(24).fill('abandon').join(' '),
                    0,
                )
            })

            await act(async () => {
                result.current.handleImportAccount()
                await new Promise(resolve => setTimeout(resolve, 0))
            })

            expect(mockErrorToast).toHaveBeenCalledOnce()
            expect(mockErrorToast).toHaveBeenCalledWith(
                'onboarding.import_account.invalid_mnemonic_title',
                'onboarding.import_account.invalid_checksum_body',
            )
            expect(logger.error).toHaveBeenCalledWith('Import account failed', {
                error,
            })
            expect(result.current.processing).toBe(false)
            expect(mockReplace).not.toHaveBeenCalled()
        })
    })

    describe('quantum account type', () => {
        beforeEach(() => {
            vi.mocked(useRoute).mockReturnValue({
                params: { accountType: 'quantum' },
            } as never)
        })

        it('uses a 25-word grid for quantum imports', () => {
            const { result } = renderHook(() => useImportAccountScreen())

            expect(result.current.mnemonicLength).toBe(25)
            expect(result.current.words).toHaveLength(25)
        })

        it('forwards the explicit quantum type to importAccount', async () => {
            mockImportAccount.mockResolvedValue(QUANTUM_ACCOUNT)
            const mnemonic = new Array(25).fill('abandon').join(' ')

            const { result } = renderHook(() => useImportAccountScreen())

            act(() => {
                result.current.updateWord(mnemonic, 0)
            })

            await act(async () => {
                result.current.handleImportAccount()
                await new Promise(resolve => setTimeout(resolve, 0))
            })

            expect(mockImportAccount).toHaveBeenCalledWith({
                mnemonicIndices: expect.any(Uint16Array),
                seed: 'quantum',
            })
        })

        it('exposes quantum title and info note keys', () => {
            const { result } = renderHook(() => useImportAccountScreen())

            expect(result.current.titleKey).toBe(
                'onboarding.import_account.quantum_title',
            )
            expect(result.current.infoNoteKey).toBe(
                'onboarding.import_account.quantum_info_note',
            )
        })
    })

    describe('algo25 account type', () => {
        beforeEach(() => {
            vi.mocked(useRoute).mockReturnValue({
                params: { accountType: null },
            } as never)
        })

        it('forwards the explicit algo25 type to importAccount and uses generic copy', async () => {
            mockImportAccount.mockResolvedValue(ALGO25_ACCOUNT)
            const mnemonic = new Array(25).fill('abandon').join(' ')

            const { result } = renderHook(() => useImportAccountScreen())

            act(() => {
                result.current.updateWord(mnemonic, 0)
            })

            await act(async () => {
                result.current.handleImportAccount()
                await new Promise(resolve => setTimeout(resolve, 0))
            })

            expect(mockImportAccount).toHaveBeenCalledWith({
                mnemonicIndices: expect.any(Uint16Array),
                seed: null,
            })
            expect(result.current.titleKey).toBe(
                'onboarding.import_account.title',
            )
            expect(result.current.infoNoteKey).toBeNull()
        })

        describe('when the words also control an existing quantum account', () => {
            const submit25Words = async () => {
                const { result } = renderHook(() => useImportAccountScreen())
                act(() => {
                    result.current.updateWord(
                        new Array(25).fill('abandon').join(' '),
                        0,
                    )
                })
                await act(async () => {
                    result.current.handleImportAccount()
                    await new Promise(resolve => setTimeout(resolve, 0))
                })
                return result
            }

            const sheetProps = () =>
                mockRequestBottomSheet.mock.calls[0][0].contents.props as {
                    address: string
                }

            beforeEach(() => {
                mockFindAlternateImportKinds.mockResolvedValue([
                    { seed: 'quantum', address: 'QUANTUMADDRESS' },
                ])
            })

            it('imports the quantum account when the user picks it', async () => {
                mockRequestBottomSheet.mockResolvedValue('import-quantum')
                mockImportAccount.mockResolvedValue([
                    {
                        id: 'quantum-1',
                        custody: { kind: 'local', seed: 'quantum' },
                        chains: { algorand: { address: 'QUANTUMADDRESS' } },
                    },
                ])

                await submit25Words()

                expect(mockFindAlternateImportKinds).toHaveBeenCalledWith(
                    null,
                    expect.any(Uint16Array),
                )
                expect(sheetProps()).toEqual({ address: 'QUANTUMADDRESS' })
                expect(mockImportAccount).toHaveBeenCalledTimes(1)
                expect(mockImportAccount).toHaveBeenCalledWith({
                    mnemonicIndices: expect.any(Uint16Array),
                    seed: 'quantum',
                })
                expect(mockReplace).toHaveBeenCalledWith('SearchAccounts', {
                    account: {
                        id: 'quantum-1',
                        custody: { kind: 'local', seed: 'quantum' },
                        chains: { algorand: { address: 'QUANTUMADDRESS' } },
                    },
                })
            })

            it('imports nothing when the user backs out', async () => {
                mockFindAlternateImportKinds.mockImplementation(
                    async (_type: unknown, indices: Uint16Array) => {
                        indices.fill(7)
                        return [{ seed: 'quantum', address: 'QUANTUMADDRESS' }]
                    },
                )

                const result = await submit25Words()

                expect(mockRequestBottomSheet).toHaveBeenCalledTimes(1)
                expect(mockImportAccount).not.toHaveBeenCalled()
                const checkedIndices = mockFindAlternateImportKinds.mock
                    .calls[0][1] as Uint16Array
                expect(Array.from(checkedIndices).every(i => i === 0)).toBe(
                    true,
                )
                expect(mockErrorToast).not.toHaveBeenCalled()
                expect(result.current.processing).toBe(false)
            })

            const flush = async (settle: () => void) => {
                await act(async () => {
                    settle()
                    await new Promise(resolve => setTimeout(resolve, 0))
                })
            }

            it('keeps the importing overlay up while the words are checked', async () => {
                mockFindAlternateImportKinds.mockReturnValue(
                    new Promise(() => {}),
                )

                const result = await submit25Words()

                expect(result.current.processing).toBe(true)
                expect(mockRequestBottomSheet).not.toHaveBeenCalled()
            })

            it('takes the importing overlay down while the sheet waits, and back up once the user picks the quantum account', async () => {
                let settleSheet: (choice: string) => void = () => {}
                let settleImport: (accounts: unknown[]) => void = () => {}
                mockRequestBottomSheet.mockReturnValue(
                    new Promise(resolve => {
                        settleSheet = resolve
                    }),
                )
                mockImportAccount.mockReturnValue(
                    new Promise(resolve => {
                        settleImport = resolve
                    }),
                )

                const result = await submit25Words()

                expect(result.current.processing).toBe(false)
                expect(mockImportAccount).not.toHaveBeenCalled()

                await flush(() => settleSheet('import-quantum'))

                expect(result.current.processing).toBe(true)
                expect(mockImportAccount).toHaveBeenCalledWith({
                    mnemonicIndices: expect.any(Uint16Array),
                    seed: 'quantum',
                })

                await flush(() => settleImport([QUANTUM_ACCOUNT]))

                expect(result.current.processing).toBe(false)
                expect(mockMarkBackupComplete).toHaveBeenCalledWith(
                    QUANTUM_ACCOUNT,
                )
                expect(mockReplace).toHaveBeenCalledWith('SearchAccounts', {
                    account: QUANTUM_ACCOUNT,
                })
            })

            it('ends the overlay with the failure toast when the quantum import fails', async () => {
                mockRequestBottomSheet.mockResolvedValue('import-quantum')
                mockImportAccount.mockRejectedValue(new Error('keystore'))

                const result = await submit25Words()

                expect(mockErrorToast).toHaveBeenCalledWith(
                    'onboarding.import_account.failed_title',
                    'onboarding.import_account.failed_body',
                )
                expect(result.current.processing).toBe(false)
                expect(mockReplace).not.toHaveBeenCalled()
            })

            it('shows the keystore copy when the import cannot read the master key', async () => {
                mockRequestBottomSheet.mockResolvedValue('import-quantum')
                mockImportAccount.mockRejectedValue(new Error('keystore'))
                vi.mocked(isMasterKeyReadError).mockReturnValueOnce(true)

                const result = await submit25Words()

                expect(mockErrorToast).toHaveBeenCalledWith(
                    'onboarding.import_account.failed_title',
                    'errors.kms.master_key_unreadable',
                )
                expect(result.current.processing).toBe(false)
            })

            it('still shows the already-added toast for a duplicate that reads as a master-key error', async () => {
                mockRequestBottomSheet.mockResolvedValue('import-quantum')
                mockImportAccount.mockRejectedValue(
                    new DuplicateAccountError('QUANTUMADDRESS'),
                )
                vi.mocked(isMasterKeyReadError).mockReturnValue(true)

                await submit25Words()

                expect(mockErrorToast).toHaveBeenCalledWith(
                    'onboarding.import_account.duplicate_account_title',
                    'onboarding.import_account.duplicate_account_body',
                )
            })

            it('shows the already-added toast when the quantum account is already in the wallet', async () => {
                mockRequestBottomSheet.mockResolvedValue('import-quantum')
                mockImportAccount.mockRejectedValue(
                    new DuplicateAccountError('QUANTUMADDRESS'),
                )

                const result = await submit25Words()

                expect(mockErrorToast).toHaveBeenCalledWith(
                    'onboarding.import_account.duplicate_account_title',
                    'onboarding.import_account.duplicate_account_body',
                )
                expect(result.current.processing).toBe(false)
            })

            it('ends the overlay with the failure toast when the sheet cannot open', async () => {
                mockRequestBottomSheet.mockRejectedValue(new Error('no host'))

                const result = await submit25Words()

                expect(mockErrorToast).toHaveBeenCalledWith(
                    'onboarding.import_account.failed_title',
                    'onboarding.import_account.failed_body',
                )
                expect(result.current.processing).toBe(false)
                expect(mockImportAccount).not.toHaveBeenCalled()
            })

            it('imports the standard account without checking where the platform has no quantum support', async () => {
                setQuantumEnabled(false)
                mockImportAccount.mockResolvedValue(ALGO25_ACCOUNT)

                await submit25Words()

                expect(mockFindAlternateImportKinds).not.toHaveBeenCalled()
                expect(mockRequestBottomSheet).not.toHaveBeenCalled()
                expect(mockImportAccount).toHaveBeenCalledWith({
                    mnemonicIndices: expect.any(Uint16Array),
                    seed: null,
                })
            })
        })
    })

    it('only checks for a quantum account behind a 25-word standard import', async () => {
        vi.mocked(useRoute).mockReturnValue({
            params: { accountType: 'quantum' },
        } as never)
        mockFindAlternateImportKinds.mockResolvedValue([
            { seed: 'quantum', address: 'QUANTUMADDRESS' },
        ])
        mockImportAccount.mockResolvedValue([QUANTUM_ACCOUNT])
        const { result } = renderHook(() => useImportAccountScreen())
        act(() => {
            result.current.updateWord(
                new Array(25).fill('abandon').join(' '),
                0,
            )
        })

        await act(async () => {
            result.current.handleImportAccount()
            await new Promise(resolve => setTimeout(resolve, 0))
        })

        expect(mockFindAlternateImportKinds).not.toHaveBeenCalled()
        expect(mockRequestBottomSheet).not.toHaveBeenCalled()
        expect(mockImportAccount).toHaveBeenCalledTimes(1)
    })

    describe('wordlist gating', () => {
        const VALID_25_WORDS = mnemonicFromSeed(
            new Uint8Array(32).fill(7),
        ).split(' ')

        beforeEach(() => {
            vi.mocked(useRoute).mockReturnValue({
                params: { accountType: null },
            } as never)
        })

        it('keeps import disabled while a slot holds a non-wordlist word', () => {
            const { result } = renderHook(() => useImportAccountScreen())

            act(() => result.current.updateWord(VALID_25_WORDS.join(' '), 0))
            act(() => result.current.updateWord('zzzz', 0))

            expect(result.current.canImport).toBe(false)
            expect(result.current.invalidWordIndices.has(0)).toBe(true)
        })

        it('enables import once every slot holds a wordlist word', () => {
            const { result } = renderHook(() => useImportAccountScreen())

            act(() => result.current.updateWord(VALID_25_WORDS.join(' '), 0))

            expect(result.current.canImport).toBe(true)
            expect(result.current.invalidWordIndices.size).toBe(0)
        })

        it('submits the normalized mnemonic when the user typed it capitalized', async () => {
            // Snapshot at call time: the hook zeroes the index buffer in its
            // finally, so inspecting the stored mock arg would see zeros.
            let submitted: number[] | null = null
            mockImportAccount.mockImplementation(
                async ({
                    mnemonicIndices,
                }: {
                    mnemonicIndices: Uint16Array
                }) => {
                    submitted = Array.from(mnemonicIndices)
                    return ALGO25_ACCOUNT
                },
            )
            const { result } = renderHook(() => useImportAccountScreen())
            const capitalized = VALID_25_WORDS.map(
                w => w.charAt(0).toUpperCase() + w.slice(1),
            ).join(' ')

            act(() => result.current.updateWord(capitalized, 0))

            await act(async () => {
                result.current.handleImportAccount()
                await new Promise(resolve => setTimeout(resolve, 0))
            })

            expect(submitted).toEqual(
                VALID_25_WORDS.map(w => MOCK_WORDLIST.indexOf(w)),
            )
        })
    })
})
