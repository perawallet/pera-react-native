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

export * from './models'
export { PqeApiError, pqeFetch, type PqeRequest } from './client'
export {
    actionChallenge,
    approvalChallenge,
    bodySha256,
    decisionTimestamp,
    jcs,
} from './statements'
export {
    decideApproval,
    registerWithWorkspace,
    signIn,
    signedRequest,
    type PqeRegistration,
} from './flows'
export { withPqeSession, type PqeSessionStore } from './session'
export {
    mlDsaPasskey,
    registerMlDsaPasskey,
    type MlDsaPasskeySecret,
} from './mldsaPasskey'
export {
    createWallet,
    fetchMe,
    fetchNetworks,
    fetchPendingApprovals,
    fetchTransaction,
    fetchTransactions,
    fetchVaults,
    fetchWalletBalances,
    fetchWallets,
    inviteUser,
    requestTransfer,
    setRoles,
    submitTransaction,
    toPqeApproval,
    toPqeBalance,
    toPqeTransaction,
} from './endpoints'
