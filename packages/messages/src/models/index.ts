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

import type {
    BaseStoreState,
    Maybe,
    Nullable,
} from '@perawallet/wallet-core-shared'
import type {
    MultiSigAccount,
    MultisigSignRequest,
} from '@perawallet/wallet-core-multisig'

export type {
    MultiSigAccount,
    MultisigSignRequest,
    SignRequestStatus,
    SignerResponse,
    TransactionList,
} from '@perawallet/wallet-core-multisig'

export type NotificationsState = BaseStoreState & {
    notificationDisabledAccounts: string[]
    /** Epoch ms; the inbox is polled until then for a request whose reply was lost. Not persisted. */
    inboxPollUntil: number
    setInboxPollUntil: (until: number) => void
    setAccountNotificationEnabled: (address: string, enabled: boolean) => void
    isAccountNotificationEnabled: (address: string) => boolean
}

export type NotificationIcon = {
    logo: string
    shape: 'circle' | 'rectangle'
}

/** `address`, when set, is the full address `text` was made from, on a party the backend trusts. */
export type NotificationArgument = {
    text: string
    address?: string
}

export const MULTISIG_NEW_SIGN_REQUEST_NOTIFICATION_TYPE =
    'multisig-new-sign-request'
export const MULTISIG_IMPORT_ACCOUNT_NOTIFICATION_TYPE =
    'multi-sig-import-account'
export const MULTISIG_DECLINED_NOTIFICATION_TYPE = 'multisig-declined'
export const MULTISIG_EXPIRED_NOTIFICATION_TYPE = 'multisig-expired'

// Per notification type the backend may omit any of these fields (rekey
// notifications carry no deeplink, for example), so absence is part of the
// model and handled by the UI rather than masked with defaults.
export type PeraNotification = {
    id: string
    type?: Maybe<string>
    accountAddress: Maybe<string>
    /** `messageTemplate` filled with each argument's backend text. */
    message: Maybe<string>
    messageTemplate?: Maybe<string>
    messageArguments?: Record<string, NotificationArgument>
    url: Maybe<string>
    createdAt: Date
    isUnread?: Maybe<boolean>
    icon?: Nullable<NotificationIcon>
}

export interface ASAInbox {
    address: string
    inboxAddress: Nullable<string>
    requestCount: number
}

export type InboxItem =
    | { type: 'multisig_import'; data: MultiSigAccount; createdAt: Date }
    | {
          type: 'multisig_sign'
          data: MultisigSignRequest
          createdAt: Date
      }
    | { type: 'asa_inbox'; data: ASAInbox; createdAt: Date }
