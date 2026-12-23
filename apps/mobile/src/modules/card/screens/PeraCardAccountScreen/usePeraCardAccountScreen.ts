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

import { useCallback, useEffect, useMemo } from 'react'
import {
    getAccountDisplayName,
    useAllAccounts,
} from '@perawallet/wallet-core-accounts'
import { useCardIssuance, useCardStore } from '@perawallet/wallet-core-card'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import type { AccountDisplayCard } from '@components/AccountDisplay'
import {
    useAccountDrawerPickerKind,
    useCardPicker,
    type AccountDrawerPickerProps,
} from '@modules/accounts'
import { trackEvent, HomeEvent } from '@analytics'
import { useLanguage } from '@hooks/useLanguage'
import { useModalState } from '@hooks/useModalState'
import { useCardScope } from '../../hooks/useCardScope'
import { useCardSessionGuard } from '../../hooks/useCardSessionGuard'
import { useReportCardOpen } from '../../hooks/useReportCardOpen'
import { cardFunnel } from '../../utils/cardFunnel'
import { findCardAccount } from '../../utils/cardAccountAddress'

type UsePeraCardAccountScreenResult = {
    /** Pera Card identity rendered in the shared AccountSelection trigger. */
    cardDisplay: AccountDisplayCard
    /** List shape and post-selection navigation for the account switcher. */
    accountPicker: AccountDrawerPickerProps
    isScannerVisible: boolean
    onScan: () => void
    onScannerClose: () => void
}

export const usePeraCardAccountScreen = (): UsePeraCardAccountScreenResult => {
    const scope = useCardScope()
    const { t } = useLanguage()
    const accounts = useAllAccounts()
    const connectedAddress = useCardStore(
        state => state.connectedFundingSourceAddress,
    )

    // The dashboard shell (not a tab) owns making sure the Baanx card gets
    // ordered once KYC clears: the KYC watch and the one-shot auto-order run
    // regardless of which tab is mounted or whether tabs become lazy. The
    // details tab mounts its own instance for display; the shared mutation
    // key keeps the two coordinated.
    const { state: issuanceState } = useCardIssuance(scope)
    useEffect(() => {
        cardFunnel.issuanceRead(issuanceState)
    }, [issuanceState])
    useReportCardOpen()
    useCardSessionGuard()

    const escrowCardAddress = useCardStore(state => state.escrowCardAddress)
    const cardDisplay = useMemo<AccountDisplayCard>(() => {
        const account = findCardAccount(
            accounts,
            connectedAddress,
            ALGORAND_CHAIN_ID,
        )
        // "Linked" is the on-chain binding (escrow card), not the locally
        // selected funding account: without the card nothing is linked yet.
        if (escrowCardAddress === null) {
            return {
                title: t('peraCard.account.navigation_title'),
                subtitle: t('peraCard.account.setup_incomplete'),
            }
        }
        return {
            title: t('peraCard.account.navigation_title'),
            subtitle: account
                ? t('peraCard.account.linked_to', {
                      name: getAccountDisplayName(account, ALGORAND_CHAIN_ID),
                  })
                : t('peraCard.account.linked_to_fallback'),
        }
    }, [accounts, connectedAddress, escrowCardAddress, t])

    // The switcher here is the shared drawer, which reads its behaviour from the
    // published kind rather than from props on the trigger. Publishing is what
    // makes selection navigate; the same shape is handed to the trigger for the
    // bottom-sheet fallback used where no drawer wraps the screen.
    const accountPicker = useCardPicker()
    useAccountDrawerPickerKind('card')

    const {
        isOpen: isScannerVisible,
        open: openScanner,
        close: onScannerClose,
    } = useModalState()
    const onScan = useCallback(() => {
        trackEvent(HomeEvent.QrScan)
        openScanner()
    }, [openScanner])

    return {
        cardDisplay,
        accountPicker,
        isScannerVisible,
        onScan,
        onScannerClose,
    }
}
