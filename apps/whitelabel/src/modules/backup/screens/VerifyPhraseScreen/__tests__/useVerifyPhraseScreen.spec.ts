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

import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSelectedAccount } from '@perawallet/wallet-core-accounts'
import type { BackupQuizQuestion } from '../../../hooks/useBackupQuiz'

const mocks = vi.hoisted(() => ({
    navigation: {
        replace: vi.fn(),
        reset: vi.fn(),
        getParent: () => mocks.mainNavigation,
    },
    mainNavigation: { popTo: vi.fn() },
    markBackupComplete: vi.fn(),
    usePreventScreenCapture: vi.fn(() => true),
    sample: {
        picks: [
            { index: 3, word: 'alpha' },
            { index: 7, word: 'bravo' },
            { index: 11, word: 'charlie' },
        ] as { index: number; word: string }[] | null,
        error: null as Error | null,
        isLoading: false,
    },
}))

vi.mock('@react-navigation/native', () => ({
    useNavigation: () => mocks.navigation,
}))

vi.mock('@hooks/usePreventScreenCapture', () => ({
    usePreventScreenCapture: mocks.usePreventScreenCapture,
}))

vi.mock('@hooks/useHomeChainScope', () => ({
    useHomeChainScope: () => ({ chainId: 'algorand', networkId: 'mainnet' }),
}))

vi.mock('@perawallet/wallet-core-backup', () => ({
    useMarkMnemonicBackupComplete: () => mocks.markBackupComplete,
}))

vi.mock('../../../hooks/useRandomMnemonicForAddress', () => ({
    useRandomMnemonicForAddress: () => mocks.sample,
}))

import { useVerifyPhraseScreen } from '../useVerifyPhraseScreen'

const ACCOUNT = {
    id: 'account-1',
    name: '',
    custody: { kind: 'local', seed: 'bip39', hd: { account: 0, keyIndex: 0 } },
    chains: { algorand: { address: 'ADDR', keyPairId: 'key-1' } },
}

const correctOption = (question: BackupQuizQuestion) =>
    question.options.indexOf(question.correctWord)

// The first question has distractors even with the test wordlist.
const answerAll = (
    screen: ReturnType<typeof useVerifyPhraseScreen>,
    { wrongFirst = false } = {},
) => {
    act(() => {
        screen.questions.forEach((question, q) => {
            const right = correctOption(question)
            screen.select(q, wrongFirst && q === 0 ? (right + 1) % 2 : right)
        })
    })
}

describe('useVerifyPhraseScreen', () => {
    beforeEach(() => {
        vi.mocked(useSelectedAccount).mockReturnValue(ACCOUNT as never)
        mocks.sample = {
            picks: [
                { index: 3, word: 'alpha' },
                { index: 7, word: 'bravo' },
                { index: 11, word: 'charlie' },
            ],
            error: null,
            isLoading: false,
        }
    })

    it('blocks screen capture while mounted', () => {
        renderHook(() => useVerifyPhraseScreen('onboarding'))

        expect(mocks.usePreventScreenCapture).toHaveBeenCalledWith(
            'backup-verify-phrase',
        )
    })

    it('asks one question per sampled word', () => {
        const { result } = renderHook(() => useVerifyPhraseScreen('onboarding'))

        expect(result.current.questions.map(q => q.position)).toEqual([
            3, 7, 11,
        ])
        expect(result.current.isComplete).toBe(false)
    })

    it('keeps every selection on screen without submitting it', () => {
        const { result } = renderHook(() => useVerifyPhraseScreen('onboarding'))

        answerAll(result.current)

        expect(result.current.isComplete).toBe(true)
        expect(result.current.questions.map(q => q.selectedWord)).toEqual([
            'alpha',
            'bravo',
            'charlie',
        ])
        expect(mocks.markBackupComplete).not.toHaveBeenCalled()
        expect(mocks.navigation.reset).not.toHaveBeenCalled()
    })

    it('marks the backup once and moves on when the right set is submitted', () => {
        const { result } = renderHook(() => useVerifyPhraseScreen('onboarding'))
        answerAll(result.current)

        act(() => result.current.submit())

        expect(mocks.markBackupComplete).toHaveBeenCalledTimes(1)
        expect(mocks.markBackupComplete).toHaveBeenCalledWith(ACCOUNT)
        // The stack holds only Done, so no back gesture reaches the phrase.
        expect(mocks.navigation.reset).toHaveBeenCalledTimes(1)
        expect(mocks.navigation.reset).toHaveBeenCalledWith({
            index: 0,
            routes: [{ name: 'OnboardingDone' }],
        })
    })

    it('marks the backup, then returns to Home past the phrase in the backup flow', () => {
        const { result } = renderHook(() => useVerifyPhraseScreen('backup'))
        answerAll(result.current)

        act(() => result.current.submit())

        expect(mocks.markBackupComplete).toHaveBeenCalledWith(ACCOUNT)
        // Popping the whole flow leaves no ShowPhrase for a back gesture.
        expect(mocks.mainNavigation.popTo).toHaveBeenCalledWith('Home')
        expect(
            mocks.markBackupComplete.mock.invocationCallOrder[0],
        ).toBeLessThan(mocks.mainNavigation.popTo.mock.invocationCallOrder[0]!)
        expect(mocks.navigation.reset).not.toHaveBeenCalled()
    })

    it('submits once on a double press', () => {
        const { result } = renderHook(() => useVerifyPhraseScreen('onboarding'))
        answerAll(result.current)

        act(() => {
            result.current.submit()
            result.current.submit()
        })

        expect(mocks.markBackupComplete).toHaveBeenCalledTimes(1)
        expect(mocks.navigation.reset).toHaveBeenCalledTimes(1)
    })

    it('flags a wrong set on submit without marking the backup', () => {
        const { result } = renderHook(() => useVerifyPhraseScreen('onboarding'))
        answerAll(result.current, { wrongFirst: true })
        expect(result.current.hasError).toBe(false)

        act(() => result.current.submit())

        expect(result.current.hasError).toBe(true)
        expect(mocks.markBackupComplete).not.toHaveBeenCalled()
        expect(mocks.navigation.reset).not.toHaveBeenCalled()
    })

    it('keeps the error showing while the user answers again', () => {
        const { result } = renderHook(() => useVerifyPhraseScreen('onboarding'))
        answerAll(result.current, { wrongFirst: true })
        act(() => result.current.submit())

        act(() => result.current.select(0, 0))

        expect(result.current.hasError).toBe(true)
    })

    it('builds new questions and clears the error on retry', () => {
        const { result } = renderHook(() => useVerifyPhraseScreen('onboarding'))
        answerAll(result.current, { wrongFirst: true })
        act(() => result.current.submit())
        const failed = result.current.questions

        act(() => result.current.retry())

        expect(result.current.hasError).toBe(false)
        expect(result.current.questions).not.toBe(failed)
        expect(result.current.questions.map(q => q.position)).toEqual([
            3, 7, 11,
        ])
        result.current.questions.forEach(q => expect(q.selectedWord).toBeNull())
    })

    it('reports a failed read and re-reads by remounting', () => {
        mocks.sample = {
            picks: null,
            error: new Error('locked'),
            isLoading: false,
        }
        const { result } = renderHook(() => useVerifyPhraseScreen('onboarding'))

        expect(result.current.hasReadError).toBe(true)
        expect(result.current.questions).toEqual([])

        act(() => result.current.reload())

        expect(mocks.navigation.replace).toHaveBeenCalledWith('VerifyPhrase')
    })
})
