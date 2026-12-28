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
    AuthorityTargetCategories,
    type AuthorityTargetCategory,
} from '@perawallet/wallet-core-accounts'
import {
    i18nKey,
    type ChainId,
    type I18nKey,
} from '@perawallet/wallet-core-chain-contract'
import { config } from '@perawallet/wallet-core-config'

import type { NavigatorScreenParams } from '@react-navigation/native'
import type { AccountPickerEmptyState } from '@components/AccountPicker'
import type { AddAccountStackParamList } from '@modules/onboarding'
import type { RekeyWarningCopy } from '../components/PreviousRekeyWarningSheet'
import type { RekeyConfirmCopy } from '../components/RekeyConfirmView'
import type { RekeyIntroCopy } from '../components/RekeyIntroScreen'
import type { RekeySuccessCopy } from '../components/RekeySuccessScreen'

export type RekeyTargetName = 'standard' | 'ledger' | 'shared'

type RekeyTargetRoute<Name extends RekeyTargetName> =
    `RekeyTo${Capitalize<Name>}`

export type RekeyTarget<Name extends RekeyTargetName = RekeyTargetName> = {
    category: AuthorityTargetCategory
    parentRoute: RekeyTargetRoute<Name>
    selectTargetScreen: `${RekeyTargetRoute<Name>}SelectTarget`
    confirmScreen: `${RekeyTargetRoute<Name>}Confirm`
    successScreen: `${RekeyTargetRoute<Name>}Success`
    testIdPrefix: string
    supportUrl: string
    introCopy: RekeyIntroCopy
    selectCopy: {
        titleKey: I18nKey
        subtitleKey: I18nKey
        emptyTitleKey: I18nKey
        emptyBodyKey: I18nKey
        addAccountKey: I18nKey
    }
    emptyVisual: AccountPickerEmptyState['visual']
    addAccountTestID: string
    /** Where Add Account opens when no account can be the new authority. */
    addAccountTarget: (
        chainId: ChainId,
    ) => NavigatorScreenParams<AddAccountStackParamList>
    confirmCopy: RekeyConfirmCopy
    warningCopy: RekeyWarningCopy
    successCopy: RekeySuccessCopy
}

// Rekey to quantum is not here: its select, intro and success screens have
// logic of their own.
export const REKEY_TARGETS: {
    [Name in RekeyTargetName]: RekeyTarget<Name>
} = {
    standard: {
        category: AuthorityTargetCategories.standard,
        parentRoute: 'RekeyToStandard',
        selectTargetScreen: 'RekeyToStandardSelectTarget',
        confirmScreen: 'RekeyToStandardConfirm',
        successScreen: 'RekeyToStandardSuccess',
        testIdPrefix: 'rekey-to-standard',
        supportUrl: config.rekeyToStandardSupportUrl,
        introCopy: {
            titleKey: i18nKey('rekey.to_standard.intro.title'),
            bodyKey: i18nKey('rekey.to_standard.intro.body'),
            learnMoreKey: i18nKey('rekey.to_standard.intro.learn_more'),
            expectLabelKey: i18nKey('rekey.to_standard.intro.expect_label'),
            ctaKey: i18nKey('rekey.to_standard.intro.cta'),
            expectationKeys: [
                i18nKey('rekey.to_standard.intro.expect_1'),
                i18nKey('rekey.to_standard.intro.expect_2'),
                i18nKey('rekey.to_standard.intro.expect_3'),
                i18nKey('rekey.to_standard.intro.expect_4'),
            ],
        },
        selectCopy: {
            titleKey: i18nKey('rekey.to_standard.select.title'),
            subtitleKey: i18nKey('rekey.to_standard.select.subtitle'),
            emptyTitleKey: i18nKey('rekey.to_standard.select.empty_title'),
            emptyBodyKey: i18nKey('rekey.to_standard.select.empty'),
            addAccountKey: i18nKey('common.add_account.label'),
        },
        emptyVisual: 'accounts',
        addAccountTestID: 'rekey_standard_add_account_button',
        addAccountTarget: () => ({ screen: 'AddAccountHome' }),
        confirmCopy: {
            titleKey: i18nKey('rekey.to_standard.confirm.title'),
            bodyKey: i18nKey('rekey.to_standard.confirm.body'),
            learnMoreKey: i18nKey('rekey.to_standard.confirm.learn_more'),
            currentAuthLabelKey: i18nKey(
                'rekey.to_standard.confirm.current_auth_label',
            ),
            feeLabelKey: i18nKey('rekey.to_standard.confirm.fee_label'),
            summaryLabelKey: i18nKey('rekey.to_standard.confirm.summary_label'),
            ctaKey: i18nKey('rekey.to_standard.confirm.cta'),
        },
        warningCopy: {
            titleKey: i18nKey(
                'rekey.to_standard.confirm.replace_warning.title',
            ),
            bodyKey: i18nKey('rekey.to_standard.confirm.replace_warning.body'),
            confirmKey: i18nKey(
                'rekey.to_standard.confirm.replace_warning.confirm',
            ),
            cancelKey: i18nKey(
                'rekey.to_standard.confirm.replace_warning.cancel',
            ),
        },
        successCopy: {
            titleKey: i18nKey('rekey.to_standard.success.title'),
            bodyKey: i18nKey('rekey.to_standard.success.body'),
            ctaKey: i18nKey('rekey.to_standard.success.cta'),
        },
    },
    ledger: {
        category: AuthorityTargetCategories.hardware,
        parentRoute: 'RekeyToLedger',
        selectTargetScreen: 'RekeyToLedgerSelectTarget',
        confirmScreen: 'RekeyToLedgerConfirm',
        successScreen: 'RekeyToLedgerSuccess',
        testIdPrefix: 'rekey-to-ledger',
        supportUrl: config.rekeyToLedgerSupportUrl,
        introCopy: {
            titleKey: i18nKey('rekey.to_ledger.intro.title'),
            bodyKey: i18nKey('rekey.to_ledger.intro.body'),
            learnMoreKey: i18nKey('rekey.to_ledger.intro.learn_more'),
            expectLabelKey: i18nKey('rekey.to_ledger.intro.expect_label'),
            ctaKey: i18nKey('rekey.to_ledger.intro.cta'),
            expectationKeys: [
                i18nKey('rekey.to_ledger.intro.expect_1'),
                i18nKey('rekey.to_ledger.intro.expect_2'),
                i18nKey('rekey.to_ledger.intro.expect_3'),
                i18nKey('rekey.to_ledger.intro.expect_4'),
            ],
        },
        selectCopy: {
            titleKey: i18nKey('rekey.to_ledger.select.title'),
            subtitleKey: i18nKey('rekey.to_ledger.select.subtitle'),
            emptyTitleKey: i18nKey('rekey.to_ledger.select.empty_title'),
            emptyBodyKey: i18nKey('rekey.to_ledger.select.empty'),
            addAccountKey: i18nKey('rekey.to_ledger.select.empty_action'),
        },
        emptyVisual: 'ledgerAccounts',
        addAccountTestID: 'rekey_ledger_import_button',
        addAccountTarget: () => ({ screen: 'ImportAccountOptions' }),
        confirmCopy: {
            titleKey: i18nKey('rekey.to_ledger.confirm.title'),
            bodyKey: i18nKey('rekey.to_ledger.confirm.body'),
            learnMoreKey: i18nKey('rekey.to_ledger.confirm.learn_more'),
            currentAuthLabelKey: i18nKey(
                'rekey.to_ledger.confirm.current_auth_label',
            ),
            feeLabelKey: i18nKey('rekey.to_ledger.confirm.fee_label'),
            summaryLabelKey: i18nKey('rekey.to_ledger.confirm.summary_label'),
            ctaKey: i18nKey('rekey.to_ledger.confirm.cta'),
        },
        warningCopy: {
            titleKey: i18nKey('rekey.to_ledger.confirm.replace_warning.title'),
            bodyKey: i18nKey('rekey.to_ledger.confirm.replace_warning.body'),
            confirmKey: i18nKey(
                'rekey.to_ledger.confirm.replace_warning.confirm',
            ),
            cancelKey: i18nKey(
                'rekey.to_ledger.confirm.replace_warning.cancel',
            ),
        },
        successCopy: {
            titleKey: i18nKey('rekey.to_ledger.success.title'),
            bodyKey: i18nKey('rekey.to_ledger.success.body'),
            ctaKey: i18nKey('rekey.to_ledger.success.cta'),
        },
    },
    shared: {
        category: AuthorityTargetCategories.shared,
        parentRoute: 'RekeyToShared',
        selectTargetScreen: 'RekeyToSharedSelectTarget',
        confirmScreen: 'RekeyToSharedConfirm',
        successScreen: 'RekeyToSharedSuccess',
        testIdPrefix: 'rekey-to-shared',
        supportUrl: config.rekeyToSharedSupportUrl,
        introCopy: {
            titleKey: i18nKey('rekey.to_shared.intro.title'),
            bodyKey: i18nKey('rekey.to_shared.intro.body'),
            learnMoreKey: i18nKey('rekey.to_shared.intro.learn_more'),
            expectLabelKey: i18nKey('rekey.to_shared.intro.expect_label'),
            ctaKey: i18nKey('rekey.to_shared.intro.cta'),
            expectationKeys: [
                i18nKey('rekey.to_shared.intro.expect_1'),
                i18nKey('rekey.to_shared.intro.expect_2'),
                i18nKey('rekey.to_shared.intro.expect_3'),
            ],
        },
        selectCopy: {
            titleKey: i18nKey('rekey.to_shared.select.title'),
            subtitleKey: i18nKey('rekey.to_shared.select.subtitle'),
            emptyTitleKey: i18nKey('rekey.to_shared.select.empty_title'),
            emptyBodyKey: i18nKey('rekey.to_shared.select.empty'),
            addAccountKey: i18nKey('rekey.to_shared.select.empty_action'),
        },
        emptyVisual: 'sharedAccounts',
        addAccountTestID: 'rekey_shared_create_button',
        addAccountTarget: chainId => ({
            screen: 'AddAccountOptions',
            params: { chainId },
        }),
        confirmCopy: {
            titleKey: i18nKey('rekey.to_shared.confirm.title'),
            bodyKey: i18nKey('rekey.to_shared.confirm.body'),
            learnMoreKey: i18nKey('rekey.to_shared.confirm.learn_more'),
            currentAuthLabelKey: i18nKey(
                'rekey.to_shared.confirm.current_auth_label',
            ),
            feeLabelKey: i18nKey('rekey.to_shared.confirm.fee_label'),
            summaryLabelKey: i18nKey('rekey.to_shared.confirm.summary_label'),
            ctaKey: i18nKey('rekey.to_shared.confirm.cta'),
        },
        warningCopy: {
            titleKey: i18nKey('rekey.to_shared.confirm.replace_warning.title'),
            bodyKey: i18nKey('rekey.to_shared.confirm.replace_warning.body'),
            confirmKey: i18nKey(
                'rekey.to_shared.confirm.replace_warning.confirm',
            ),
            cancelKey: i18nKey(
                'rekey.to_shared.confirm.replace_warning.cancel',
            ),
        },
        successCopy: {
            titleKey: i18nKey('rekey.to_shared.success.title'),
            bodyKey: i18nKey('rekey.to_shared.success.body'),
            ctaKey: i18nKey('rekey.to_shared.success.cta'),
        },
    },
}
