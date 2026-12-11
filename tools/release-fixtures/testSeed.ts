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

// The one public phrase every secret in a release fixture derives from. It is
// the 24-word vector the integration suite already pins, so a fixture never
// holds key material that protects anything.

export const TEST_SEED_MNEMONIC =
    'champion say kitchen sock defense example mesh body sample artwork warfare canvas item recall cheese total floor cycle such asthma okay immense lake street'

/** BIP-39 entropy of {@link TEST_SEED_MNEMONIC}. */
export const TEST_SEED_ENTROPY_HEX =
    '2617fdec6703969ce2f0c7bf01a7dc10d76d66c9cf2e5966db6187099ee31f2e'

/** `algosdk.mnemonicFromSeed` of {@link TEST_SEED_ENTROPY_HEX}: the entropy read as an Ed25519 seed. */
export const TEST_SEED_ALGO25_MNEMONIC =
    'tooth violin wait cushion clown poet mandate side dawn orchard hour illegal sweet flower layer conduct sleep horn rail observe despair wedding ill ability dolphin'

/** Account 0, 1 and 2 of {@link TEST_SEED_MNEMONIC} at `m/44'/283'/0'/0/n`. */
export const TEST_SEED_ALGORAND_ADDRESSES = [
    'RP35URKAEVP6PA3WIJGDGA3FZKNV76E7Y2QZPEJ4TDLV72T326B3IOFX7A',
    'BDB4LLM3GUIPLBMVOQX6WWDIDZTIS67UQLE2LBVEUWTI5KBT57JNVI5QKU',
    'SE3DEKH5K3WJX4ULS4UXUSSUOSAPNQNLTCULWWA2LLYAFFXJXCR3XXQ27Y',
] as const
