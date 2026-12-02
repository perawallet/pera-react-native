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

import type { NavigatorScreenParams } from '@react-navigation/native'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'

export type OnboardingStackParamList = {
    Welcome: undefined
    SetPasscode: undefined
    EnableBiometrics: undefined
    BackupIntro: undefined
    ShowPhrase: undefined
    VerifyPhrase: undefined
    OnboardingDone: undefined
}

export type BackupStackParamList = {
    ShowPhrase: undefined
    VerifyPhrase: undefined
}

export type SendStackParamList = {
    SelectAsset: undefined
    Recipient: undefined
    Amount: undefined
    Review: undefined
    Result: undefined
}

export type MainStackParamList = {
    Home: undefined
    AssetDetail: { assetId: string; chainId: ChainId }
    /** `assetId` names the asset-filtered history the row was opened from, which holds it. */
    TransactionDetail: { chainId: ChainId; txId: string; assetId?: string }
    Send: NavigatorScreenParams<SendStackParamList>
    Receive: { chainId?: ChainId }
    Backup: NavigatorScreenParams<BackupStackParamList>
    Settings: undefined
    SettingsCurrency: undefined
    SettingsLanguage: undefined
    SettingsSecurity: undefined
    SettingsRecoveryPhrase: undefined
    SettingsRemoveWallet: undefined
    SettingsAbout: undefined
}
