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

import { useCallback } from 'react'
import {
    findAccountByAddressOn,
    isWatchAccount,
    useAllAccounts,
} from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { ASAInbox, InboxItem } from '@perawallet/wallet-core-messages'
import type { MultiSigAccount } from '@perawallet/wallet-core-multisig'
import { pushScreen } from '@modules/deeplink/core'
import { useCapability } from '@hooks/useCapability'
import { useToast } from '@hooks/useToast'
import { useBottomSheet } from '@modules/bottom-sheet'
import { useHandleMultisigSignTap } from '@modules/multisig'
import {
    MultisigInvitationDetailContent,
    type MultisigInvitationDetailContentResult,
} from '@modules/messages/components/MultisigInvitationDetailContent'
import { accountFunnel } from '@utils/accountFunnel'
import type { MultisigInvitationParam } from '../routes/types'
import type { AccountAssetsInboxItem } from './useAccountAssetInboxes'

const toInvitationParam = (
    invitation: MultiSigAccount,
): MultisigInvitationParam => ({
    customId: invitation.customId,
    createdAt: invitation.createdAt.toISOString(),
    address: invitation.address,
    version: invitation.version,
    threshold: invitation.threshold,
    participantAddresses: invitation.participantAddresses,
})

export type UseHandleInboxItemPressResult = (
    item: InboxItem | AccountAssetsInboxItem,
) => void

/**
 * Returns the canonical handler for acting on an inbox item. This is the
 * single source of truth for "what happens when you open an inbox message":
 * the inbox list calls it on tap, and `useNotificationPress` calls it after
 * resolving a multisig notification to its matching inbox item — so both
 * entry points share one code path instead of routing through a store.
 */
// Navigation goes through `pushScreen` (the global navigationRef) rather than
// `useAppNavigation`: `useNotificationDeeplinkListener` reaches this hook from
// RootComponent, which sits above NavigationContainer, so `useNavigation` has
// no context there and throws during render on every launch.
/** `scope` is the one the inbox was fetched on, so its asset requests live there. */
export const useHandleInboxItemPress = (
    scope: ChainScope,
): UseHandleInboxItemPressResult => {
    const { errorToast } = useToast()
    const handleMultisigSignTap = useHandleMultisigSignTap()
    const { request: requestBottomSheet } = useBottomSheet()
    const canUseAssetInbox = useCapability({ anyChain: 'assetInbox' })
    const canUseMultisig = useCapability({ anyChain: 'multisig' })
    const accounts = useAllAccounts()

    const openInvitationDetail = useCallback(
        async (invitation: MultisigInvitationParam) => {
            const result =
                await requestBottomSheet<MultisigInvitationDetailContentResult>(
                    {
                        contents: (
                            <MultisigInvitationDetailContent
                                invitation={invitation}
                            />
                        ),
                        options: {
                            size: 'modal',
                            enablePanDownToClose: true,
                            autoCreateContainer: false,
                        },
                    },
                )

            if (result === 'accept') {
                accountFunnel.started('import_shared')
                pushScreen('Messages', {
                    screen: 'MultisigInvitationName',
                    params: { invitation },
                })
            }
        },
        [requestBottomSheet],
    )

    return useCallback(
        (item: InboxItem | AccountAssetsInboxItem) => {
            switch (item.type) {
                case 'account_assets': {
                    pushScreen('Messages', {
                        screen: 'AssetTransferRequests',
                        params: { accountId: item.data.account.id },
                    })
                    return
                }
                case 'asa_inbox': {
                    if (!canUseAssetInbox) return
                    const asaInbox = item.data as ASAInbox
                    const account = findAccountByAddressOn(
                        accounts,
                        scope.chainId,
                        asaInbox.address,
                    )
                    // Only an account that can claim has an inbox to open.
                    if (!account || isWatchAccount(account)) return
                    pushScreen('Messages', {
                        screen: 'AssetTransferRequests',
                        params: { accountId: account.id },
                    })
                    return
                }
                case 'multisig_import': {
                    if (!canUseMultisig) return
                    void openInvitationDetail(toInvitationParam(item.data))
                    return
                }
                case 'multisig_sign': {
                    if (!canUseMultisig) return
                    handleMultisigSignTap(item.data)
                    return
                }
                default: {
                    errorToast(
                        'common.not_implemented.title',
                        'common.not_implemented.body',
                    )
                }
            }
        },
        [
            errorToast,
            handleMultisigSignTap,
            openInvitationDetail,
            canUseAssetInbox,
            canUseMultisig,
            scope,
            accounts,
        ],
    )
}
