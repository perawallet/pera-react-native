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

import { describe, it, expect, vi, beforeEach } from 'vitest'
import React from 'react'
import { render, screen, fireEvent } from '@test-utils/render'
import { Text } from 'react-native'
import { EmptyState } from '../EmptyState'

const mockIsDarkMode = vi.hoisted(() => ({ value: false }))

vi.mock('@hooks/useIsDarkMode', () => ({
    useIsDarkMode: () => mockIsDarkMode.value,
}))

vi.mock('@assets/icons/passkey-hero-light.svg', () => ({
    default: () => <div data-testid='passkey-light' />,
}))
vi.mock('@assets/icons/passkey-hero-dark.svg', () => ({
    default: () => <div data-testid='passkey-dark' />,
}))

describe('EmptyState', () => {
    beforeEach(() => {
        mockIsDarkMode.value = false
    })

    it('renders the title and the full body', () => {
        render(
            <EmptyState
                visual='accounts'
                title='No accounts'
                body='Add one to get started.'
                placement='screen'
            />,
        )

        expect(screen.getByText('No accounts')).toBeTruthy()
        const body = screen.getByText('Add one to get started.')
        expect(body.getAttribute('numberoflines')).toBeNull()
    })

    it('shows no illustration for an icon visual', () => {
        render(
            <EmptyState
                visual='accounts'
                title='T'
                body='B'
                placement='tab'
            />,
        )

        expect(screen.queryByTestId('passkey-light')).toBeNull()
        expect(screen.queryByTestId('passkey-dark')).toBeNull()
    })

    it('shows the light illustration for the passkeys visual', () => {
        render(
            <EmptyState
                visual='passkeys'
                title='T'
                body='B'
                placement='screen'
            />,
        )

        expect(screen.getByTestId('passkey-light')).toBeTruthy()
        expect(screen.queryByTestId('passkey-dark')).toBeNull()
    })

    it('shows the dark illustration in dark mode', () => {
        mockIsDarkMode.value = true
        render(
            <EmptyState
                visual='passkeys'
                title='T'
                body='B'
                placement='screen'
            />,
        )

        expect(screen.getByTestId('passkey-dark')).toBeTruthy()
        expect(screen.queryByTestId('passkey-light')).toBeNull()
    })

    it('fires the primary action and each secondary action', () => {
        const onPrimary = vi.fn()
        const onBuy = vi.fn()
        render(
            <EmptyState
                visual='assets'
                title='T'
                body='B'
                placement='inline'
                action={{
                    label: 'Receive',
                    onPress: onPrimary,
                    testID: 'primary',
                }}
                secondaryActions={[
                    { label: 'Buy', onPress: onBuy, testID: 'buy' },
                ]}
            />,
        )

        fireEvent.click(screen.getByTestId('primary'))
        fireEvent.click(screen.getByTestId('buy'))

        expect(onPrimary).toHaveBeenCalledTimes(1)
        expect(onBuy).toHaveBeenCalledTimes(1)
        expect(screen.getByText('Receive')).toBeTruthy()
        expect(screen.getByText('Buy')).toBeTruthy()
    })

    it('renders no button without actions', () => {
        render(
            <EmptyState
                visual='accounts'
                title='T'
                body='B'
                placement='screen'
            />,
        )

        expect(screen.queryByRole('button')).toBeNull()
    })

    it('shows the loading view while loading', () => {
        render(
            <EmptyState
                visual='accounts'
                title='Title'
                body='B'
                placement='screen'
                isLoading
                loadingView={<Text>Loading now</Text>}
            />,
        )

        expect(screen.getByText('Loading now')).toBeTruthy()
        expect(screen.queryByText('Title')).toBeNull()
    })

    it('disables the primary button while its action is loading', () => {
        const onPress = vi.fn()
        render(
            <EmptyState
                visual='quantumAccounts'
                title='T'
                body='B'
                placement='screen'
                action={{
                    label: 'Create',
                    onPress,
                    isLoading: true,
                    testID: 'create',
                }}
            />,
        )

        fireEvent.click(screen.getByTestId('create'))

        expect(onPress).not.toHaveBeenCalled()
    })
})
