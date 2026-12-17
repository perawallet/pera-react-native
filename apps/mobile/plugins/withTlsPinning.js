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
 * Pins the hosts in tls-pins.js at the OS level: a <pin-set> in Android's
 * network security config and NSPinnedDomains in iOS's ATS dictionary. The OS
 * enforces both for every client on the system TLS stack, so the app's
 * requests are pinned whichever fetch implementation sends them (expo/fetch
 * runs its own URLSession and OkHttp client, which a JS-level pinning library
 * never sees), and from the first launch, with nothing at runtime to switch
 * it off.
 *
 * With `requireCoverage`, prebuild fails when any of `buildUrls` (the
 * backend, algod and indexer URLs the build bakes in) would go out unpinned.
 * The check runs inside the mods so reading the config (expo start, tests)
 * never trips it.
 */

/* eslint-disable @typescript-eslint/no-require-imports */
const {
  withAndroidManifest,
  withDangerousMod,
  withInfoPlist,
} = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');
const {
  PIN_SET_EXPIRATION,
  PINNED_DOMAINS,
  PINNED_ROOT_SPKI_HASHES,
} = require('./tls-pins');
/* eslint-enable @typescript-eslint/no-require-imports */

const RESOURCE_NAME = 'network_security_config';

// Setting a network security config makes Android ignore the debug manifests'
// android:usesCleartextTraffic, so the debug build types get their own copy
// that keeps cleartext open for Metro.
const CLEARTEXT_SOURCE_SETS = ['debug', 'debugOptimized'];

/**
 * @param {{ allowCleartext: boolean }} options
 * @returns {string}
 */
function buildNetworkSecurityConfigXml({ allowCleartext }) {
  const pins = PINNED_ROOT_SPKI_HASHES.map(
    (hash) => `            <pin digest="SHA-256">${hash}</pin>`,
  ).join('\n');
  const domainConfigs = PINNED_DOMAINS.map(
    (domain) => `    <domain-config cleartextTrafficPermitted="false">
        <domain includeSubdomains="true">${domain}</domain>
        <pin-set expiration="${PIN_SET_EXPIRATION}">
${pins}
        </pin-set>
    </domain-config>`,
  ).join('\n');

  return `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="${allowCleartext}" />
${domainConfigs}
</network-security-config>
`;
}

/**
 * @param {{ manifest: { application?: Array<{ $: Record<string, string> }> } }} androidManifest
 * @returns {typeof androidManifest}
 */
function setNetworkSecurityConfigAttribute(androidManifest) {
  const application = androidManifest?.manifest?.application?.[0];
  if (!application || !application.$) {
    throw new Error('withTlsPinning: AndroidManifest has no <application> node');
  }
  application.$['android:networkSecurityConfig'] = `@xml/${RESOURCE_NAME}`;
  return androidManifest;
}

/**
 * @param {Record<string, unknown>} infoPlist
 * @returns {Record<string, unknown>}
 */
function addPinnedDomainsToInfoPlist(infoPlist) {
  const ats = infoPlist.NSAppTransportSecurity ?? {};
  const pinnedDomains = Object.fromEntries(
    PINNED_DOMAINS.map((domain) => [
      domain,
      {
        NSIncludesSubdomains: true,
        NSPinnedCAIdentities: PINNED_ROOT_SPKI_HASHES.map((hash) => ({
          'SPKI-SHA256-BASE64': hash,
        })),
      },
    ]),
  );
  infoPlist.NSAppTransportSecurity = {
    ...ats,
    NSPinnedDomains: { ...ats.NSPinnedDomains, ...pinnedDomains },
  };
  return infoPlist;
}

/**
 * Label-anchored, so lookalikes such as evil-api.perawallet.app don't match.
 *
 * @param {string} hostname
 * @returns {boolean}
 */
function isPinnedHost(hostname) {
  const host = hostname.toLowerCase();
  return PINNED_DOMAINS.some(
    (domain) => host === domain || host.endsWith(`.${domain}`),
  );
}

/**
 * @param {(string | undefined)[]} buildUrls
 */
function assertBuildUrlsPinned(buildUrls) {
  const problems = buildUrls.flatMap((url, index) => {
    if (!url) {
      return [`buildUrls[${index}] is unset`];
    }
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return [`${url} is not a URL`];
    }
    if (parsed.protocol !== 'https:') {
      return [`${url} is not https`];
    }
    if (!isPinnedHost(parsed.hostname)) {
      return [`${url} is outside the pinned domains`];
    }
    return [];
  });

  if (problems.length > 0) {
    throw new Error(
      `withTlsPinning: this build would send requests unpinned. Every backend, algod and indexer URL must be https under ${PINNED_DOMAINS.join(' or ')}:\n  ${problems.join('\n  ')}`,
    );
  }
}

/**
 * @param {import('expo/config').ExpoConfig} config
 * @param {{ buildUrls: (string | undefined)[], requireCoverage: boolean }} props
 */
const withTlsPinning = (config, { buildUrls, requireCoverage }) => {
  const checkCoverage = () => {
    if (requireCoverage) {
      assertBuildUrlsPinned(buildUrls);
    }
  };

  config = withInfoPlist(config, (config) => {
    checkCoverage();
    config.modResults = addPinnedDomainsToInfoPlist(config.modResults);
    return config;
  });

  config = withAndroidManifest(config, (config) => {
    checkCoverage();
    setNetworkSecurityConfigAttribute(config.modResults);
    return config;
  });

  config = withDangerousMod(config, [
    'android',
    async (config) => {
      const sourceSets = path.join(config.modRequest.platformProjectRoot, 'app/src');
      const write = (sourceSet, allowCleartext) => {
        const dir = path.join(sourceSets, sourceSet, 'res/xml');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(
          path.join(dir, `${RESOURCE_NAME}.xml`),
          buildNetworkSecurityConfigXml({ allowCleartext }),
        );
      };
      write('main', false);
      for (const sourceSet of CLEARTEXT_SOURCE_SETS) {
        write(sourceSet, true);
      }
      return config;
    },
  ]);

  return config;
};

module.exports = Object.assign(withTlsPinning, {
  addPinnedDomainsToInfoPlist,
  assertBuildUrlsPinned,
  buildNetworkSecurityConfigXml,
  isPinnedHost,
  setNetworkSecurityConfigAttribute,
});
