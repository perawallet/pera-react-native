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

/* eslint-disable @typescript-eslint/no-require-imports */
const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');
const fs = require('fs');
const { buildStubs } = require('./metro-stubs');
const { applyOverride, collectOverrides } = require('./brand-overrides');

// ponytail: no EVM build gates (mobile's metro-build-gates.js), so viem and
// every chain package ship even in an Algorand-only brand. Port the gates
// when bundle size matters.

const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '../..');

// Same allow-list as app.config.ts: an unknown BRAND must not resolve outside brands/.
const brandId = process.env.BRAND ?? 'default';
const brandsRoot = path.resolve(projectRoot, 'brands');
if (!fs.readdirSync(brandsRoot).includes(brandId)) {
    throw new Error(`Unknown BRAND "${brandId}"`);
}
const srcRoot = path.resolve(projectRoot, 'src');
// Read once: adding or removing an override needs a Metro restart.
const brandOverrides = collectOverrides(path.resolve(brandsRoot, brandId), srcRoot);

const defaultConfig = getDefaultConfig(projectRoot);

const watchFolders = [monorepoRoot];

const nodeModulesPaths = [
    path.resolve(projectRoot, 'node_modules'),
    path.resolve(monorepoRoot, 'node_modules'),
    ...fs
        .readdirSync(path.resolve(monorepoRoot, 'extensions'))
        .map(name => path.resolve(monorepoRoot, 'extensions', name, 'node_modules'))
        .filter(p => fs.existsSync(p)),
];

const { assetExts, sourceExts } = defaultConfig.resolver;

const aliasMap = {
    '@brand': path.resolve(brandsRoot, brandId),
    // The shared file even when the brand overrides it, so an override can wrap it.
    '@base': srcRoot,
    '@components': path.resolve(projectRoot, 'src/components'),
    '@modules': path.resolve(projectRoot, 'src/modules'),
    '@hooks': path.resolve(projectRoot, 'src/hooks'),
    '@theme': path.resolve(projectRoot, 'src/theme'),
    '@i18n': path.resolve(projectRoot, 'src/i18n'),
    '@navigation': path.resolve(projectRoot, 'src/navigation'),
    '@utils': path.resolve(projectRoot, 'src/utils'),
};

const polyfillMap = {
    // Node.js core modules (including node: prefix variants)
    'node:crypto': path.resolve(projectRoot, 'node_modules/react-native-quick-crypto'),
    'crypto': path.resolve(projectRoot, 'node_modules/react-native-quick-crypto'),
    'buffer': path.resolve(projectRoot, 'node_modules/@craftzdog/react-native-buffer'),
    'stream': path.resolve(projectRoot, 'node_modules/readable-stream'),
    'base64-js': path.resolve(projectRoot, 'node_modules/react-native-quick-base64'),
    'util': path.resolve(projectRoot, 'node_modules/util'),
    // Polyfill package names (for when Babel has already transformed the import)
    'react-native-quick-crypto': path.resolve(projectRoot, 'node_modules/react-native-quick-crypto'),
    '@craftzdog/react-native-buffer': path.resolve(projectRoot, 'node_modules/@craftzdog/react-native-buffer'),
    'readable-stream': path.resolve(projectRoot, 'node_modules/readable-stream'),
    'react-native-quick-base64': path.resolve(projectRoot, 'node_modules/react-native-quick-base64'),
};

// AsyncStorage is not a Pera dependency and must never become one: it would
// be a second, unencrypted persistence layer beside MMKV. The specifier
// arrives anyway because @walletconnect/keyvaluestorage's react-native entry
// requires it at module scope and @walletconnect/core loads that entry even
// when Core({ storage }) supplies our own store — so it is aliased to a stub
// whose every member throws (metro-shims/async-storage.ts).
const asyncStoragePackage = '@react-native-async-storage/async-storage';
const asyncStorageStub = path.resolve(projectRoot, 'metro-shims/async-storage.ts');

const resolveWorkspaceSource = (context, moduleName, platform, prefix, root) => {
    const rest = moduleName.replace(prefix, '');
    const [packageName, ...subpathParts] = rest.split('/');
    const subpath = subpathParts.join('/');
    // A subpath export can be backed by either a flat file (src/webauthn.ts)
    // or a directory barrel (src/queue/index.ts) — try both shapes.
    const candidatePaths = subpath
        ? [
              path.resolve(monorepoRoot, root, packageName, 'src', `${subpath}.ts`),
              path.resolve(monorepoRoot, root, packageName, 'src', subpath, 'index.ts'),
          ]
        : [path.resolve(monorepoRoot, root, packageName, 'src', 'index.ts')];
    const sourcePath = candidatePaths.find(candidate => fs.existsSync(candidate));
    return sourcePath ? context.resolveRequest(context, sourcePath, platform) : null;
};

const customResolveRequest = (context, moduleName, platform) => {
    // First branch on purpose: every early return below is a path this swap
    // would otherwise miss. Deep imports are redirected too — resolving one to
    // the real package would defeat the whole alias.
    if (
        moduleName === asyncStoragePackage ||
        moduleName.startsWith(asyncStoragePackage + '/')
    ) {
        return { filePath: asyncStorageStub, type: 'sourceFile' };
    }

    // Strip Vite ?raw suffix so Metro can find the actual file
    if (moduleName.endsWith('?raw')) {
        return context.resolveRequest(context, moduleName.slice(0, -4), platform);
    }

    for (const [alias, aliasPath] of Object.entries(aliasMap)) {
        if (moduleName.startsWith(alias + '/')) {
            const fullPath = path.join(aliasPath, moduleName.substring(alias.length + 1));
            return context.resolveRequest(context, fullPath, platform);
        }
    }

    if (polyfillMap[moduleName]) {
        return {
            filePath: require.resolve(polyfillMap[moduleName]),
            type: 'sourceFile',
        };
    }

    // Workspace packages resolve to source. Convenience only — every package's
    // dist must be correct on its own. The native Falcon provider for quantum
    // accounts comes from kms's second bundle behind a `react-native` export
    // condition, held by tools/check-kms-pq-dist.mjs.
    if (moduleName.startsWith('@perawallet/wallet-core-') && !moduleName.includes('devtools')) {
        const resolved = resolveWorkspaceSource(context, moduleName, platform, '@perawallet/wallet-core-', 'packages');
        if (resolved) return resolved;
    }
    if (moduleName === '@perawallet/wallet-extension-platform-driver') {
        return context.resolveRequest(
            context,
            path.resolve(monorepoRoot, 'extensions', 'platform-react-native', 'src', 'index.ts'),
            platform,
        );
    }
    if (moduleName.startsWith('@perawallet/wallet-extension-')) {
        const resolved = resolveWorkspaceSource(context, moduleName, platform, '@perawallet/wallet-extension-', 'extensions');
        if (resolved) return resolved;
    }

    // Force resolution of critical packages to this app's node_modules
    const forceResolveModules = [
        'react',
        'react-native',
        'react-native-nitro-modules',
        '@tanstack/react-query',
    ];
    if (forceResolveModules.includes(moduleName)) {
        return context.resolveRequest(context, path.resolve(projectRoot, 'node_modules', moduleName), platform);
    }

    // tslib's exports map lists `import` before `default` (1.x sends it to
    // modules/index.js, 2.x to tslib.es6.mjs), and Metro matches conditions in
    // map order, so with `import` enabled (see unstable_conditionNames below) a
    // plain `require("tslib")` from a CJS WalletConnect module lands on the ESM
    // wrapper. That wrapper destructures `__extends` off a default import of the
    // UMD build, which is undefined here, so it throws at module scope — before
    // AppRegistry.registerComponent runs, which surfaces as "App entry not
    // found" rather than as a stack in the app. Redirect to the CJS build.
    if (moduleName === 'tslib') {
        const resolved = context.resolveRequest(context, moduleName, platform);
        if (resolved?.type === 'sourceFile') {
            if (/tslib\.es6\.m?js$/.test(resolved.filePath)) {
                return {
                    type: 'sourceFile',
                    filePath: resolved.filePath.replace(/tslib\.es6\.m?js$/, 'tslib.js'),
                };
            }
            if (/[\\/]modules[\\/]index\.js$/.test(resolved.filePath)) {
                return {
                    type: 'sourceFile',
                    filePath: path.resolve(path.dirname(resolved.filePath), '..', 'tslib.js'),
                };
            }
        }
        return resolved;
    }

    // falcon-1024 ships a dual build whose ESM entry (dist/index.js)
    // instantiates its WASM with a module-level `await`. hermesc rejects
    // top-level await in release bundles. Because this package lists the
    // `import` condition before `require` and we enable both (see
    // unstable_conditionNames below), Metro picks the ESM entry. Redirect to
    // the sibling CJS build (identical API, synchronous WASM instantiation).
    // Its bare `__filename` read is guarded by patches/falcon-1024@0.2.0.patch.
    if (moduleName === 'falcon-1024') {
        const resolved = context.resolveRequest(context, moduleName, platform);
        if (resolved?.type === 'sourceFile' && /[\\/]dist[\\/]index\.js$/.test(resolved.filePath)) {
            return {
                type: 'sourceFile',
                filePath: resolved.filePath.replace(/index\.js$/, 'index.cjs'),
            };
        }
        return resolved;
    }

    // viem ships stub accounts/ and chains/ package.json files whose `main`
    // points at _cjs, and native Metro's mainFields pick them over viem's exports
    // map. Two copies then load and `instanceof BaseError` fails across entry
    // points, so swap the resolved _cjs path for its _esm twin.
    if (moduleName === 'viem' || moduleName.startsWith('viem/')) {
        const resolved = context.resolveRequest(context, moduleName, platform);
        if (resolved?.type === 'sourceFile' && /[\\/]viem[\\/]_cjs[\\/]/.test(resolved.filePath)) {
            return {
                type: 'sourceFile',
                filePath: resolved.filePath.replace(/([\\/]viem[\\/])_cjs([\\/])/, '$1_esm$2'),
            };
        }
        return resolved;
    }

    try {
        return context.resolveRequest(context, moduleName, platform);
    } catch (error) {
        // Metro sometimes appends .js to @noble/hashes subpaths that are only
        // exported without the extension in package.json
        if (moduleName.includes('@noble/hashes') && moduleName.endsWith('.js')) {
            try {
                return context.resolveRequest(context, moduleName.slice(0, -3), platform);
            } catch {
                // If it still fails, throw original error
            }
        }
        throw error;
    }
};

// Wraps the resolver rather than living inside it: every early `return` above
// is a path the swap would otherwise miss, and several of them (the alias
// branch in particular) re-enter Metro's own resolver, not this one.
const resolveRequest = (context, moduleName, platform) => {
    const resolved = customResolveRequest(context, moduleName, platform);
    if (resolved?.type !== 'sourceFile') return resolved;
    const stub = buildStubs[resolved.filePath];
    if (stub) return { type: 'sourceFile', filePath: stub };
    return applyOverride(brandOverrides, moduleName, resolved);
};

/** @type {import('expo/metro-config').MetroConfig} */
module.exports = {
    ...defaultConfig,
    watchFolders,
    transformer: {
        ...defaultConfig.transformer,
        babelTransformerPath: require.resolve('./metro-raw-transformer.js'),
    },
    resolver: {
        ...defaultConfig.resolver,
        nodeModulesPaths,
        assetExts: assetExts.filter(ext => ext !== 'svg'),
        sourceExts: [...sourceExts, 'svg', 'sql'],
        // Several @algorandfoundation packages (e.g. react-native-keystore) ship
        // an `exports` map with only an `import` condition, which Metro's
        // default iOS/Android conditions ([react-native, default]) never match.
        // Additive: packages exposing react-native/default still match those
        // first (matching follows the package's own condition order).
        unstable_conditionNames: ['require', 'import'],
        resolveRequest,
    },
};
