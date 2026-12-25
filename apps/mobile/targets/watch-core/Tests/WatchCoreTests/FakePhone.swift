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
import Foundation

/// Stands in for `PhoneLink.send`: records every action and answers each with the
/// same reply, where nil means the phone wasn't reached.
actor FakePhone {
    private(set) var sent: [String] = []
    private let reply: String?

    init(reply: String?) {
        self.reply = reply
    }

    func send(_ json: String) -> String? {
        sent.append(json)
        return reply
    }
}
