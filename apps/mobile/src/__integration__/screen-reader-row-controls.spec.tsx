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

import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@test-utils/render'
import type { Contact } from '@perawallet/wallet-core-contacts'
import { PWTouchableOpacity } from '@components/core/PWTouchableOpacity'
import { SpotBannerCarousel } from '@modules/banners/components/SpotBannerCarousel'
import { ConnectionRow } from '@modules/settings/screens/ConnectionsSettingsScreen/ConnectionRow'
import { PayInAddressBlock } from '@modules/onramp/components/OnrampPayInCard/PayInAddressBlock'
import { ContactRow } from '@modules/contacts/screens/ContactListScreen/ContactRow'
import { FilterRow } from '@modules/accounts/components/FilterRow'
import { AssetItemView } from '@modules/assets/components/AssetItem/AssetItemView'

vi.mock('@components/core/PWTouchableOpacity', async importOriginal => {
    const actual =
        await importOriginal<
            typeof import('@components/core/PWTouchableOpacity')
        >()
    return {
        ...actual,
        PWTouchableOpacity: vi.fn(actual.PWTouchableOpacity),
    }
})

const ADDRESS = 'A'.repeat(58)

const rowProps = (testID: string) =>
    vi
        .mocked(PWTouchableOpacity)
        .mock.calls.map(([props]) => props)
        .findLast(props => props.testID === testID)

const pressableAround = (control: HTMLElement) =>
    control.parentElement?.closest('[tabindex]') ?? null

const runOnlyAction = (testID: string) => {
    const props = rowProps(testID)
    expect(props?.accessibilityActions).toHaveLength(1)
    const { name } = props!.accessibilityActions![0]!
    props?.onAccessibilityAction?.({
        nativeEvent: { actionName: name },
    } as never)
}

// VoiceOver reads a pressable as one element and never offers the controls inside it.
describe('Flow: a screen reader reaches the controls on a pressable row', () => {
    afterEach(() => {
        vi.mocked(PWTouchableOpacity).mockClear()
    })

    it('Given a spot banner, when Close is pressed, then it dismisses from outside the card button', () => {
        const banner = {
            id: '1',
            text: 'Try staking',
            imageUrl: 'https://cdn.pera.test/x.png',
            url: 'pera://x',
            isUrlExternal: false,
        }
        const onPress = vi.fn()
        const onDismiss = vi.fn()
        render(
            <SpotBannerCarousel
                banners={[banner]}
                onPress={onPress}
                onDismiss={onDismiss}
            />,
        )

        const close = screen.getByTestId('spot_banner_card_dismiss')
        expect(pressableAround(close)).toBeNull()
        fireEvent.click(close)

        expect(onDismiss).toHaveBeenCalledWith(banner)
        expect(onPress).not.toHaveBeenCalled()
    })

    it('Given a connection, when Disconnect is pressed, then it revokes from outside the row button', () => {
        const connection = {
            id: 'c1',
            kind: 'walletconnect',
            title: 'dApp',
            subtitle: 'dapp.test',
            onOpen: vi.fn(),
        } as unknown as Parameters<typeof ConnectionRow>[0]['connection']
        const onRevoke = vi.fn()
        render(
            <ConnectionRow
                connection={connection}
                onRevoke={onRevoke}
            />,
        )

        const revoke = screen.getByTestId('connection_revoke_c1')
        expect(pressableAround(revoke)).toBeNull()
        fireEvent.click(revoke)

        expect(onRevoke).toHaveBeenCalledWith(connection)
        expect(connection.onOpen).not.toHaveBeenCalled()
    })

    it('Given a pay-in address, then Copy sits outside the long-press area', () => {
        render(
            <PayInAddressBlock
                label='Address'
                value={ADDRESS}
            />,
        )

        const copy = screen.getByRole('button', {
            name: 'contacts.view_contact.copy',
        })
        expect(pressableAround(copy)).toBeNull()
    })

    it('Given a contact row, when its screen reader action runs, then the QR opens', () => {
        const contact: Contact = {
            id: 'alice',
            name: 'Alice',
            addresses: { algorand: ADDRESS },
        }
        const onShowQR = vi.fn()
        render(
            <ContactRow
                contact={contact}
                onShowQR={onShowQR}
                onSelect={vi.fn()}
            />,
        )

        runOnlyAction(`contact_row_${ADDRESS}`)

        expect(onShowQR).toHaveBeenCalledWith(contact)
    })

    it('Given a filter row, then the row itself reads as a switch with its state', () => {
        render(
            <FilterRow
                label='Hide zero balances'
                description='Only shows held assets'
                value
                onToggle={vi.fn()}
                testID='filter'
            />,
        )

        expect(rowProps('filter')).toMatchObject({
            accessibilityRole: 'switch',
            accessibilityState: { checked: true },
        })
    })

    it('Given a suspicious asset row, then its warning is offered as an action', () => {
        render(
            <AssetItemView
                asset={{
                    assetId: '123',
                    name: 'Scam',
                    unitName: 'SCM',
                    peraMetadata: { verificationTier: 'suspicious' },
                }}
                chainId='algorand'
                onPress={vi.fn()}
            />,
        )

        expect(rowProps('asset_row_123')?.accessibilityActions).toEqual([
            {
                name: 'showWarning',
                label: 'asset_details.token_warning.suspicious_title',
            },
        ])
    })

    it('Given an asset row that is not pressable, then it does not swallow the controls inside it', () => {
        render(
            <AssetItemView
                asset={{ assetId: '123', name: 'Coin', unitName: 'CN' }}
                chainId='algorand'
            />,
        )

        expect(rowProps('asset_row_123')?.accessible).toBe(false)
    })
})
