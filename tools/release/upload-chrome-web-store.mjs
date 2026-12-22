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

// node tools/release/upload-chrome-web-store.mjs <zip|crx>
//
// Uploads an extension package to its Chrome Web Store item as the pending draft.
// It never publishes: submit-chrome-web-store.mjs sends a stable version to review.
// A .crx (tools/release/sign-extension-crx.mjs) is sent with the two
// X-Goog-Upload headers Google documents for verified CRX uploads; a .zip goes
// as a plain POST body.
//
// Env:
//   CWS_*    see chrome-web-store-client.mjs
//   DRY_RUN  when "1": check inputs, print the target, upload nothing

import { readFile } from 'node:fs/promises'

import { openStoreItem } from './chrome-web-store-client.mjs'

const main = async packagePath => {
    if (!packagePath) throw new Error('no package path given')
    const store = openStoreItem()
    const packageBytes = await readFile(packagePath).catch(() => {
        throw new Error(`cannot read ${packagePath}`)
    })

    if (process.env.DRY_RUN === '1') {
        console.log(
            `DRY_RUN: would upload ${packagePath} (${packageBytes.length} bytes) to the configured item`,
        )
        return
    }

    const { crxVersion } = await store.uploadPackage(packagePath, packageBytes)
    console.log(`Uploaded ${crxVersion ?? 'the package'} as a draft.`)
}

await main(process.argv[2]).catch(error => {
    console.error(`upload-chrome-web-store: ${error.message}`)
    process.exit(1)
})
