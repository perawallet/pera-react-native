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

/**
 * Every string handed to `new URL` while `work` runs. On a device each one is
 * a pass of the app's JavaScript URL parser, which is the cost a fixture must
 * not add to the sample.
 */
export const urlsParsedDuring = async (
    work: () => Promise<void>,
): Promise<string[]> => {
    const RealURL = globalThis.URL
    const parsed: string[] = []
    globalThis.URL = class extends RealURL {
        constructor(input: string | URL, base?: string | URL) {
            parsed.push(String(input))
            super(input, base)
        }
    }
    try {
        await work()
    } finally {
        globalThis.URL = RealURL
    }
    return parsed
}
