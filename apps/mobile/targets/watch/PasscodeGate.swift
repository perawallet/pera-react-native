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
import LocalAuthentication

/// A watch without a passcode opens for anyone who picks it up, so it may show
/// requests but never approve them.
enum PasscodeGate {
    static func hasPasscode() -> Bool {
        #if targetEnvironment(simulator)
        // The simulator has no passcode to set; approvals must still be testable there.
        return true
        #else
        var error: NSError?
        return LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: &error)
        #endif
    }
}
