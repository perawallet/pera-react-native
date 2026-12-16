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

/*
 * The TLS pin set baked into the native build by withTlsPinning, and read by
 * tools/check-pinned-chains.mjs. Plain CommonJS so both can load it without a
 * build step.
 *
 * Every pinned host is served through Cloudflare, whose Universal SSL issues
 * edge certificates from exactly three partner CAs - Google Trust Services,
 * Let's Encrypt and SSL.com - and may switch between them on any renewal
 * (https://developers.cloudflare.com/ssl/reference/certificate-authorities/).
 * Pinning the union of their TLS roots survives every rotation Cloudflare can
 * make on its own, while still rejecting any other CA (corporate proxies,
 * user- or MDM-installed roots, mis-issuance).
 *
 * Roots only: leaves rotate every ~90 days with fresh keys and CAs rotate
 * intermediates without notice. A root's key is identical in its self-signed
 * and cross-signed variants, so these hold on old devices that validate
 * through the GlobalSign / Certum cross-signs too.
 *
 * Hashes come from the PEMs each CA publishes (pki.goog, letsencrypt.org/certs,
 * ssl.com/repository):
 *   openssl x509 -in root.pem -pubkey -noout \
 *     | openssl pkey -pubin -outform DER \
 *     | openssl dgst -sha256 -binary | openssl enc -base64
 *
 * There is no runtime off switch: a CA move outside this set breaks traffic to
 * the pinned hosts until an app update ships. Run `pnpm check:ssl-pins` before
 * every release.
 */

const PINNED_ROOT_SPKI_HASHES = Object.freeze([
  // Google Trust Services - GTS Root R1
  'hxqRlPTu1bMS/0DITB1SSu0vd4u/8l8TjPgfaAp63Gc=',
  // Google Trust Services - GTS Root R2
  'Vfd95BwDeSQo+NUYxVEEIlvkOlWY2SalKK1lPhzOx78=',
  // Google Trust Services - GTS Root R3
  'QXnt2YHvdHR3tJYmQIr0Paosp6t/nggsEGD4QJZ3Q0g=',
  // Google Trust Services - GTS Root R4
  'mEflZT5enoR1FuXLgYYGqnVEoZvmf9c2bVBpiOjYQ0c=',
  // Let's Encrypt - ISRG Root X1
  'C5+lpZ7tcVwmwQIMcRtPbsQtWLABXhQzejna0wHFr8M=',
  // Let's Encrypt - ISRG Root X2
  'diGVwiVYbubAI3RW4hB9xU8e/CH2GnkuvVFZE8zmgzI=',
  // SSL.com TLS RSA Root CA 2022
  'K89VOmb1cJAN3TK6bf4ezAbJGC1mLcG2Dh97dnwr3VQ=',
  // SSL.com TLS ECC Root CA 2022
  'G/ANXI8TwJTdF+AFBM8IiIUPEv0Gf6H5LA/b9guG4yE=',
  // SSL.com Root Certification Authority RSA
  '0cRTd+vc1hjNFlHcLgLCHXUeWqn80bNDH/bs9qMTSPo=',
  // SSL.com Root Certification Authority ECC
  'oyD01TTXvpfBro3QSZc1vIlcMjrdLTiL/M9mLCPX+Zo=',
]);

// Subdomains are always pinned too: the Pera API and EVM RPC proxy sit under
// api., the Algorand node and indexer under chain.
const PINNED_DOMAINS = Object.freeze(['api.perawallet.app', 'chain.perawallet.app']);

// Android stops enforcing the pin-set after this date (yyyy-MM-dd), so an
// abandoned build degrades to normal TLS instead of failing forever. iOS has no
// equivalent. Refresh to roughly a year out with every release.
const PIN_SET_EXPIRATION = '2027-07-08';

module.exports = {
  PINNED_ROOT_SPKI_HASHES,
  PINNED_DOMAINS,
  PIN_SET_EXPIRATION,
};
