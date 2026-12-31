/*
 Copyright 2022-2025 Pera Wallet, LDA
 Licensed under the Apache License, Version 2.0 (the "License");
 you may not use this file except in compliance with the License.
 You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0
 Unless required by applicable law or agreed to in writing, software
 distributed under the License is distributed on an "AS IS" BASIS,
 WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 See the License for the specific language governing permissions and
 limitations under the License
 */

import { execSync } from 'node:child_process'
import {
    cpSync,
    existsSync,
    mkdirSync,
    readFileSync,
    readdirSync,
    renameSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import {
    assertNoLeftOutSdks,
    assertPageProviders,
    includedPageProviders,
    pageProviderEntry,
} from './bundle-content.mjs'
import { assertExtensionPagesCsp, buildExtensionPagesCsp } from './csp.mjs'
import {
    findMissingAssetReferences,
    findUnreferencedScaleVariants,
    vendorAssetPath,
} from './expo-assets.mjs'
import {
    assertReleaseEnv,
    assertStampedManifest,
    stampManifest,
} from './manifest.mjs'
import {
    WEB_CONFIG_ALLOWLIST,
    assertE2eEvmRpcOverrideAllowed,
    assertWebConfigAllowlisted,
    bakedAppEnvironment,
    bakedIntegrityFlags,
    overrideEvmRpcUrls,
} from './web-config.mjs'

const requireFromHere = createRequire(import.meta.url)

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const mobileDir = path.resolve(root, '../mobile')
const dist = path.join(root, 'dist')

const SURFACES = ['popup', 'expanded', 'approval', 'offscreen']
// Popup: 423.53x705.5 CSS layout at 0.85 zoom = a 360x599.675 physical popup.
// zoom scales the declared box and Chrome sizes the popup window to rendered
// content, so declaring 360x600 directly would shrink the real popup to
// 306x510. The height stays just under Chrome's 600px popup cap rather than
// exactly on it: at fractional Windows display scales a box on the cap can
// round past it, and Chrome's auto-sizing then alternates between two layouts
// every frame (the app's tab bar visibly jumps). Window dimensions don't see
// this zoom; the react-native-web patch in pnpm-workspace.yaml divides them by
// it.
const POPUP_CSS =
    '<style>html,body{width:423.53px;height:705.5px;margin:0;overflow:hidden}html{zoom:0.85}#root{width:100%;height:100%}</style>'
// Web-only, all surfaces: react-native-web renders <Text> as selectable HTML
// (native RN text isn't selectable), so a click-drag over any label selects
// text instead of feeling like a native drag/scroll gesture. `user-select:
// none` restores the app-like feel; text inputs are re-enabled explicitly so
// typing/editing/selecting-to-copy in a field still works. Scrollable
// containers also need an explicit, always-visible scrollbar: RNW scroll
// containers rely on the OS scrollbar, which on macOS ("show scrollbars:
// when scrolling") is invisible at rest, so desktop users have no visual cue
// the popup's fixed-size body scrolls at all. The thumb uses a single
// mid-gray, not a `prefers-color-scheme: dark` media query, because
// light/dark here is decided by the app's own in-extension theme setting
// (`useSettings().theme` / `useIsDarkMode`), which a user can force
// independently of their OS theme -- a light-OS user who forces dark-in-app
// would otherwise get the light-mode near-black thumb, nearly invisible
// against a dark app background. Mid-gray at 0.5 alpha reads against both
// light and dark grounds, so one rule covers every OS/app theme combination.
//
// html/body background-color and the startup mark's color are the pre-mount
// fallback: before React mounts (or if the themed root View below it ever
// fails to cover the viewport), these colors paint instead of the browser's
// default grey/white. They follow `prefers-color-scheme` unless the surface
// boot script found a forced in-app theme and set `data-pera-theme` on
// <html> (mirrored to localStorage by useStartupThemeMirror.web, since the
// settings store itself persists asynchronously). Once mounted, the themed
// root View in app-root/AppShellThemedRoot paints on top. Hex values mirror
// apps/mobile/src/theme/colors.ts: light = palette.white (#FFFFFF), dark =
// palette.gray[900] (#18181B), matching theme.ts's light/dark `background`.
const GLOBAL_WEB_CSS = `<style>
html, body { background-color: #FFFFFF; }
@media (prefers-color-scheme: dark) { html, body { background-color: #18181B; } }
.pera-bootstrap { position: fixed; inset: 0; display: grid; place-items: center; color: #18181B; }
.pera-bootstrap img { width: 48px; height: 48px; }
@media (prefers-color-scheme: dark) { .pera-bootstrap { color: #FFFFFF; } }
html[data-pera-theme=light], html[data-pera-theme=light] body { background-color: #FFFFFF; }
html[data-pera-theme=dark], html[data-pera-theme=dark] body { background-color: #18181B; }
html[data-pera-theme=light] .pera-bootstrap { color: #18181B; }
html[data-pera-theme=dark] .pera-bootstrap { color: #FFFFFF; }
*, *::before, *::after { -webkit-user-select: none; user-select: none; }
input, textarea, [contenteditable], [contenteditable="true"] { -webkit-user-select: text; user-select: text; }
* { scrollbar-width: thin; scrollbar-color: rgba(128,128,128,0.5) transparent; }
*::-webkit-scrollbar { width: 8px; height: 8px; }
*::-webkit-scrollbar-track { background: transparent; }
*::-webkit-scrollbar-thumb { background: rgba(128,128,128,0.5); border-radius: 4px; }
*::-webkit-scrollbar-thumb:hover { background: rgba(128,128,128,0.7); }
/* RN UIs never rely on browser scroll anchoring (native scroll views have none); left on, it fights collapsing/expanding content and can cause scroll-position feedback loops. */
* { overflow-anchor: none; }
</style>`

// Key and values mirror apps/mobile/src/hooks/useStartupThemeMirror.web.ts.
const STARTUP_THEME_BOOT =
    "try{var t=localStorage.getItem('pera.startupTheme');if(t==='light'||t==='dark')document.documentElement.dataset.peraTheme=t}catch(e){}\n"

rmSync(dist, { recursive: true, force: true })

// 0. Bake backend credentials into packages/config before anything reads
// them. Metro (step 1 below) resolves @perawallet/wallet-core-* packages
// straight from `src/` (see apps/mobile/metro.config.js), so generated-env.ts
// just needs to exist on disk. The service-worker/content-script esbuild
// bundles (step 2+) have no such source alias — they resolve every
// @perawallet/wallet-core-*/@perawallet/wallet-extension-* package through
// node_modules -> package.json "main"/exports -> dist/, so each of those
// packages must be built here too, or esbuild ships whatever `dist` happens
// to already exist on disk (nothing, on a clean CI checkout — this job runs
// on its own runner with no access to the separate "Build" job's output).
const monorepoRoot = path.resolve(root, '../..')
execSync('bash tools/dev/generate-config.sh', {
    cwd: monorepoRoot,
    stdio: 'inherit',
    env: { ...process.env, CONFIG_ALLOWLIST: WEB_CONFIG_ALLOWLIST.join(' ') },
})
const generatedEnvPath = path.join(
    monorepoRoot,
    'packages/config/src/generated-env.ts',
)
assertWebConfigAllowlisted(readFileSync(generatedEnvPath, 'utf8'))
// The e2e bundle (`pnpm --filter browser bundle:e2e`) bakes no real EVM node,
// so no part of the extension, the offscreen document included, can reach one.
// Rewritten before config is built below, which is what bakes the file in.
const e2eEvmRpcUrl = process.env.PERA_E2E_EVM_RPC_URL
if (e2eEvmRpcUrl) {
    const source = readFileSync(generatedEnvPath, 'utf8')
    assertE2eEvmRpcOverrideAllowed(bakedAppEnvironment(source))
    writeFileSync(generatedEnvPath, overrideEvmRpcUrls(source, e2eEvmRpcUrl))
}
// packages/config and the workspace packages it depends on (e.g.
// chain-contract, whose dist/index.d.ts config's types resolve to) must be
// rebuilt right after generate-config.sh (not just picked up by the broader
// turbo build below) so the freshly generated generated-env.ts is what's
// baked into config's dist, not a stale cache from a previous run with
// different secrets.
execSync('pnpm --filter "@perawallet/wallet-core-config..." build', {
    cwd: monorepoRoot,
    stdio: 'inherit',
})
// Build every other workspace package/extension apps/browser depends on
// (transitively), via turbo's own dependency graph — so esbuild's dist-based
// resolution above always has something real to resolve to.
execSync('pnpm exec turbo run build --filter=...browser', {
    cwd: monorepoRoot,
    stdio: 'inherit',
})
const generatedEnv = readFileSync(generatedEnvPath, 'utf8')
const integrityFlags = bakedIntegrityFlags(generatedEnv)
assertReleaseEnv({
    appEnvironment: bakedAppEnvironment(generatedEnv),
    integrityFlags,
})
if (Object.values(integrityFlags).includes(false)) {
    console.warn(
        '\n⚠ WEB_INTEGRITY_MINT/BEARER/ENROL_ENABLED are not all on: the extension ' +
            'has no API key, so guarded Pera backend calls will 401. ' +
            'Set them in the repo-root .env (see apps/browser/README.md).\n',
    )
}

// 1. Export the react-native-web UI bundle straight into dist/
execSync(`pnpm exec expo export --platform web --output-dir "${dist}"`, {
    cwd: mobileDir,
    stdio: 'inherit',
})

// Chrome rejects unpacked extensions containing top-level names that start
// with "_" (reserved, except _locales) — expo export emits _expo/.
renameSync(path.join(dist, '_expo'), path.join(dist, 'expo-static'))
// expo export always writes EAS Update's metadata.json; nothing in the
// extension reads it.
rmSync(path.join(dist, 'metadata.json'), { force: true })

const assetsDir = path.join(dist, 'assets')
const listAssetPaths = () =>
    existsSync(assetsDir)
        ? readdirSync(assetsDir, { recursive: true, withFileTypes: true })
              .filter(entry => entry.isFile())
              .map(entry =>
                  path
                      .relative(dist, path.join(entry.parentPath, entry.name))
                      .split(path.sep)
                      .join('/'),
              )
        : []

// Package images ship under their pnpm store path; move them somewhere short
// (see expo-assets.mjs) and point the bundle at the new path below.
const vendorMoves = new Map()
for (const assetPath of listAssetPaths()) {
    const target = vendorAssetPath(assetPath)
    if (target === null) continue
    if ([...vendorMoves.values()].includes(target)) {
        throw new Error(`two package assets would ship as ${target}`)
    }
    vendorMoves.set(assetPath, target)
}
for (const [from, to] of vendorMoves) {
    mkdirSync(path.dirname(path.join(dist, to)), { recursive: true })
    renameSync(path.join(dist, from), path.join(dist, to))
}
rmSync(path.join(assetsDir, '__node_modules'), { recursive: true, force: true })

// Patch JS bundles: Metro bakes the chunk URL with the pre-rename "_expo/"
// prefix; replace it so dynamic imports resolve to the renamed path.
const jsBundleDir = path.join(dist, 'expo-static', 'static', 'js', 'web')
let chunkFiles
try {
    chunkFiles = readdirSync(jsBundleDir).filter(f => f.endsWith('.js'))
} catch (error) {
    throw new Error(
        `JS bundle dir not found at ${jsBundleDir} — Metro output structure ` +
            'may have changed; update the /_expo/ patch loop in build.mjs',
        { cause: error },
    )
}
for (const file of chunkFiles) {
    const filePath = path.join(jsBundleDir, file)
    let patched = readFileSync(filePath, 'utf8').replaceAll(
        '/_expo/',
        '/expo-static/',
    )
    for (const [from, to] of vendorMoves) {
        patched = patched.replaceAll(`"/${from}"`, `"/${to}"`)
    }
    writeFileSync(filePath, patched)
}

// 1b. Fonts: expo's web export bakes fontFamily names into the JS but emits
// no font files (the expo-font plugin is native-prebuild-only). Ship the six
// families the app registers (app.config.builder.js UIAppFonts/expo-font
// list) and map them with @font-face under the exact non-iOS family names
// the theme resolves on web (constants/fonts.ts — isIOS() is false).
const FONT_FAMILIES = [
    'DMSansRegular',
    'DMSansMedium',
    'DMSansSemiBold',
    'DMSansBold',
    'DMMonoRegular',
    'DMMonoMedium',
]
mkdirSync(path.join(dist, 'fonts'), { recursive: true })
const fontFaces = []
for (const family of FONT_FAMILIES) {
    const source = path.join(mobileDir, 'assets/fonts', `${family}.ttf`)
    cpSync(source, path.join(dist, 'fonts', `${family}.ttf`))
    fontFaces.push(
        `@font-face{font-family:'${family}';src:url('./fonts/${family}.ttf') format('truetype');font-display:swap}`,
    )
}
writeFileSync(path.join(dist, 'fonts.css'), fontFaces.join('\n') + '\n')

// 1c. dotlottie (PWLottie's web renderer) instantiates a wasm engine at
// runtime, and its default loader fetches it from cdn.jsdelivr.net/unpkg —
// remotely hosted code in extension pages: a CDN or npm-artifact compromise
// would execute in the wallet's own origin, and Chrome Web Store rejects
// remote code outright. Ship the wasm like sqlite3.wasm (step 2b) and point
// the loader at it (configureLottieWasm.web.ts). Resolved through
// dotlottie-react's own dependency graph so the copied binary can never skew
// from the dotlottie-web version Metro bundles.
const requireFromMobile = createRequire(path.join(mobileDir, 'package.json'))
const requireFromDotLottieReact = createRequire(
    requireFromMobile.resolve('@lottiefiles/dotlottie-react'),
)
cpSync(
    requireFromDotLottieReact.resolve(
        '@lottiefiles/dotlottie-web/dotlottie-player.wasm',
    ),
    path.join(dist, 'dotlottie-player.wasm'),
)

// Config's dist was rebuilt in step 0, so reading its chain list here is safe.
const { config: chainConfig } = await import('@perawallet/wallet-core-config')
const chainIds = chainConfig.chains.enabled

const bundleScript = async options => {
    const { metafile } = await build({
        ...options,
        bundle: true,
        target: 'chrome120',
        metafile: true,
    })
    assertNoLeftOutSdks(metafile, chainIds, path.basename(options.outfile))
    return metafile
}

// 2. Bundle the extension service worker
await bundleScript({
    entryPoints: [path.join(root, 'src/background/index.ts')],
    outfile: path.join(dist, 'background.js'),
    format: 'esm',
    define: {
        __PERA_DAPP_PROVIDERS__: JSON.stringify(
            includedPageProviders(chainIds),
        ),
    },
    alias: {
        '@perawallet/wallet-extension-vault-chrome/vault/autolock':
            path.join(
                root,
                '../../extensions/vault-chrome/src/vault/autolock.ts',
            ),
        // esbuild also rewrites subpaths of an aliased package, so the
        // /messaging entry needs its own, longer key.
        '@perawallet/wallet-extension-platform-chrome/messaging': path.join(
            root,
            '../../extensions/platform-chrome/src/messaging.ts',
        ),
        '@perawallet/wallet-extension-platform-chrome': path.join(
            root,
            '../../extensions/platform-chrome/src/index.ts',
        ),
        '@perawallet/wallet-core-browser-runtime': path.join(
            root,
            '../../packages/browser-runtime/src/index.ts',
        ),
    },
})

// 2b. Bundle the sqlite worker and ship the wasm binary next to it.
// ESM bundle requires `new Worker(url, { type: 'module' })` for module semantics.
await bundleScript({
    entryPoints: [path.join(root, 'src/offscreen/db-worker.ts')],
    outfile: path.join(dist, 'db-worker.js'),
    format: 'esm',
})
cpSync(
    requireFromHere.resolve('@sqlite.org/sqlite-wasm/sqlite3.wasm'),
    path.join(dist, 'sqlite3.wasm'),
)

// 2b'. The vault's Argon2id worker, spawned by name from the extension pages
// (ARGON2_WORKER_URL in vault-chrome's vault/argon2.ts).
await bundleScript({
    entryPoints: [
        path.join(
            root,
            '../../extensions/vault-chrome/src/vault/argon2-worker.ts',
        ),
    ],
    outfile: path.join(dist, 'argon2-worker.js'),
    format: 'esm',
})

// 2c. Content scripts. MAIN world (inject-main) and isolated world (relay) are
// separate bundles so Chrome can load each into its declared world.
const contentScript = {
    format: 'iife', // content scripts are classic scripts, not ES modules
    alias: {
        // Narrow alias: content scripts run on every http/https page, so
        // they get only the pure dapp wire (content-wire.ts), not the
        // full runtime barrel (approval bridge, connection clients,
        // integrity key store) that the service-worker build above
        // aliases to.
        '@perawallet/wallet-core-browser-runtime': path.join(
            root,
            '../../packages/browser-runtime/src/dapp/content-wire.ts',
        ),
    },
}
// One MAIN-world bundle holds every page provider, since the relay accepts only
// the first script's handshake. Its entry is written from the chain list.
const injectMain = await bundleScript({
    ...contentScript,
    stdin: {
        contents: pageProviderEntry(chainIds),
        resolveDir: path.join(root, 'src/content'),
        loader: 'ts',
    },
    outfile: path.join(dist, 'content-inject-main.js'),
})
assertPageProviders(injectMain, chainIds)
for (const [entry, outfile] of [
    ['src/content/relay-isolated.ts', 'content-relay-isolated.js'],
    ['src/content/discover-main.ts', 'content-discover-main.js'],
    ['src/content/discover-relay.ts', 'content-discover-relay.js'],
    ['src/content/bidali-main.ts', 'content-bidali-main.js'],
    ['src/content/bidali-relay.ts', 'content-bidali-relay.js'],
    ['src/content/webauthn-main.ts', 'content-webauthn-main.js'],
    ['src/content/webauthn-relay.ts', 'content-webauthn-relay.js'],
    ['src/content/integrity-check.ts', 'content-integrity-check.js'],
]) {
    await bundleScript({
        ...contentScript,
        entryPoints: [path.join(root, entry)],
        outfile: path.join(dist, outfile),
    })
}

// 3. Surface HTMLs: one exported bundle, per-surface flag injected via an
//    EXTERNAL script — MV3 CSP (script-src 'self') forbids inline scripts.
const indexHtml = readFileSync(
    path.join(dist, 'index.html'),
    'utf8',
).replaceAll('_expo/', 'expo-static/')
if (!indexHtml.includes('<head>') || !indexHtml.includes('</head>')) {
    throw new Error(
        'exported index.html has no <head>/</head> tag — expo export output shape changed',
    )
}
for (const surface of SURFACES) {
    writeFileSync(
        path.join(dist, `surface-${surface}.js`),
        `window.__PERA_SURFACE__=${JSON.stringify(surface)}\n${STARTUP_THEME_BOOT}`,
    )
    let html = indexHtml.replace(
        '<head>',
        `<head><link rel="stylesheet" href="./fonts.css"><script src="./surface-${surface}.js"></script>${GLOBAL_WEB_CSS}`,
    )
    if (surface === 'popup') {
        // Inject at the END of <head> (not the start) so these rules come
        // after expo's own "#expo-reset" reset stylesheet in source order.
        // Both use equal-specificity html/body/#root selectors, so without
        // this ordering expo-reset's `height:100%` (which resolves against
        // Chrome's auto-sizing popup window, not a fixed viewport) wins the
        // cascade and collapses the popup to ~30px tall.
        html = html.replace('</head>', `${POPUP_CSS}</head>`)
    }
    writeFileSync(path.join(dist, `${surface}.html`), html)
}
rmSync(path.join(dist, 'index.html'))

// 4. Manifest. The CSP is generated rather than committed so each build only
// trusts its own environment's frame origins. Imported here, not at the top,
// because packages/config is rebuilt against the fresh generated-env above.
const { config, getIframeOrigins, getPeraDeploymentConfig } =
    await import('@perawallet/wallet-core-config')
const frameUrls = [
    config.discoverBaseUrl,
    config.integrityCheckOrigin,
    config.termsOfServiceUrl,
    // A deployment the build has no Bidali host for contributes ''.
    ...['live', 'developer']
        .map(deployment => getPeraDeploymentConfig(deployment).bidaliBaseUrl)
        .filter(Boolean),
]
const unparseableFrameUrls = frameUrls.filter(
    url => getIframeOrigins(url).length === 0,
)
if (unparseableFrameUrls.length > 0) {
    throw new Error(
        `configured iframe URLs do not parse: ${unparseableFrameUrls.join(', ')}`,
    )
}
const frameOrigins = frameUrls.flatMap(getIframeOrigins)
const extensionPagesCsp = buildExtensionPagesCsp({
    appEnvironment: config.appEnvironment,
    frameOrigins,
})
assertExtensionPagesCsp(extensionPagesCsp, {
    appEnvironment: config.appEnvironment,
    requiredFrameOrigins: frameOrigins,
})
const { version: packageVersion } = JSON.parse(
    readFileSync(path.join(root, 'package.json'), 'utf8'),
)
const manifest = stampManifest(
    JSON.parse(readFileSync(path.join(root, 'manifest.json'), 'utf8')),
    {
        packageVersion,
        appVersion: process.env.APP_VERSION,
        buildNumber: process.env.BUILD_NUMBER,
        appEnvironment: config.appEnvironment,
    },
)
assertStampedManifest(manifest, { appEnvironment: config.appEnvironment })
manifest.content_security_policy = { extension_pages: extensionPagesCsp }
writeFileSync(
    path.join(dist, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
)

// 4b. Extension icons (toolbar/action + management page), referenced by the
// manifest's `icons` and `action.default_icon` maps.
cpSync(path.join(root, 'icons'), path.join(dist, 'icons'), { recursive: true })

// Regression guard: Chrome rejects reserved names
const reservedNames = readdirSync(dist).filter(
    name => name.startsWith('_') && name !== '_locales',
)
if (reservedNames.length > 0) {
    throw new Error(
        `dist contains names reserved by Chrome: ${reservedNames.join(', ')}`,
    )
}

// Regression guard: the baked config must actually reach every surface, not
// just the Metro UI bundle. Metro resolves @perawallet/wallet-core-* straight
// from src/ (so it always sees a fresh generated-env.ts), while the esbuild
// surfaces below resolve through node_modules -> dist/. When those two
// disagree, the popup talks to the right backend and the service worker
// silently talks to the committed staging default with no API key — which is
// indistinguishable from "the feature is just broken". Compare them instead of
// trusting the build order.
const uiBundleDir = path.join(dist, 'expo-static', 'static', 'js', 'web')
const readAll = dir =>
    readdirSync(dir)
        .filter(name => name.endsWith('.js'))
        .map(name => readFileSync(path.join(dir, name), 'utf8'))
        .join('\n')
const uiCode = readAll(uiBundleDir)
const workerCode = readFileSync(path.join(dist, 'background.js'), 'utf8')

// The whole generated object, not just one URL: a stale dist can differ in
// any entry (a flag, an API key) and still carry the right backend. Matched as
// one object literal, entries in order and nothing else, because a single key
// can also appear with its schema default elsewhere in the bundle. Only key
// names are reported, since the values include credentials.
const bakedEntries = [...generatedEnv.matchAll(/^ {2}(\w+): (.+),$/gm)].map(
    ([, key, literal]) => [key, JSON.parse(literal)],
)
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
// esbuild keeps `key: "value"`; Metro's minifier rewrites it to `key:'value'`
// and booleans to `!0` / `!1`.
const bakedValuePattern = value => {
    if (value === true) return '(?:true|!0)'
    if (value === false) return '(?:false|!1)'
    if (typeof value === 'number') return escapeRegExp(String(value))
    const forms = [...new Set([value, JSON.stringify(value).slice(1, -1)])]
    return `(?:${forms.map(form => `"${escapeRegExp(form)}"|'${escapeRegExp(form)}'`).join('|')})`
}
const bakedObjectPattern = new RegExp(
    `\\{\\s*${bakedEntries
        .map(([key, value]) => `${key}\\s*:\\s*${bakedValuePattern(value)}`)
        .join('\\s*,\\s*')}\\s*,?\\s*\\}`,
)
const assertBakedConfig = (code, surface) => {
    if (bakedEntries.length === 0 || bakedObjectPattern.test(code)) return
    throw new Error(
        `${surface} does not contain the generated config ` +
            `(${bakedEntries.map(([key]) => key).join(', ')}): the esbuild ` +
            'surfaces were bundled against a stale packages/*/dist. Most likely ' +
            'a turbo cache hit restored dist/** over the freshly built config ' +
            '(see globalEnv and the config build inputs in turbo.json).',
    )
}
assertBakedConfig(workerCode, 'background.js')
assertBakedConfig(uiCode, 'the exported UI bundle')
// The UI bundle must point dotlottie at the wasm shipped in step 1c — the
// exact call in configureLottieWasm.web.ts survives minification because
// `chrome.runtime.getURL` is a global member expression and its string
// argument is used once. Asserting the CDN literals' *absence* instead would
// never pass: dotlottie-web bakes its jsdelivr/unpkg default URLs into the
// bundle whether or not they are overridden at runtime.
if (!/getURL\(["']dotlottie-player\.wasm["']\)/.test(uiCode)) {
    throw new Error(
        'the exported UI bundle does not wire dotlottie to the bundled ' +
            'dotlottie-player.wasm — the loader would fall back to fetching ' +
            'its wasm from a public CDN at runtime. Check that PWLottie.tsx ' +
            'still imports ./configureLottieWasm and that the .web.ts file ' +
            "keeps the inline getURL('dotlottie-player.wasm') call.",
    )
}

// Deliberately NOT asserting "no staging host appears anywhere": the committed
// staging defaults in packages/config/src/main.ts are schema defaults, so their
// string literals are compiled into every bundle even when an override wins at
// runtime. Presence proves nothing; the checks above (that every *configured*
// entry reached both bundles) are the ones with signal.

// The content scripts and the service worker exist to stay small and
// dependency-free: they run on every https page (content) or wake on every
// message (worker). One dropped `type` keyword on an `import type` in
// packages/browser-runtime/src/dapp/transport.ts pulls the whole dapp
// handler graph — and with it the signing package and react-native — into a
// bundle that is supposed to hold the wire only. Ceilings are roughly double
// today's size: they catch a graph leak, not ordinary growth.
const BUNDLE_LIMITS = [
    ['content-inject-main.js', 32 * 1024],
    ['content-relay-isolated.js', 16 * 1024],
    ['content-integrity-check.js', 16 * 1024],
    ['background.js', 3 * 1024 * 1024],
]

// Bundled code keeps no module paths, so the marker has to be a string the
// handler graph leaves behind. 'react-native' survives as a literal in the
// packages the handlers pull in; 'ConnectionHandler' is in every dApp handler
// factory's name, which survives because esbuild keeps top-level function names.
const FORBIDDEN_SYMBOLS = ['react-native', 'ConnectionHandler']

for (const [name, maxBytes] of BUNDLE_LIMITS) {
    const file = path.join(dist, name)
    const code = readFileSync(file, 'utf8')
    if (Buffer.byteLength(code) > maxBytes) {
        throw new Error(
            `${name} is ${Buffer.byteLength(code)} bytes, over its ${maxBytes}-byte ceiling — ` +
                'something pulled a new dependency graph into it. Check the ' +
                '`import type` declarations on the dapp/browser-runtime seam.',
        )
    }
    const leaked = FORBIDDEN_SYMBOLS.filter(symbol => code.includes(symbol))
    if (leaked.length > 0) {
        throw new Error(
            `${name} contains ${leaked.join(', ')} — the dapp handler graph leaked into it.`,
        )
    }
}

// 5. Drop the image scale variants the web bundle cannot load (see
// expo-assets.mjs), then prove every asset it does load is still shipped.
for (const variant of findUnreferencedScaleVariants(listAssetPaths(), uiCode)) {
    rmSync(path.join(dist, variant))
}
const missingAssets = findMissingAssetReferences(uiCode, listAssetPaths())
if (missingAssets.length > 0) {
    throw new Error(
        `the exported UI bundle loads assets dist does not contain: ${missingAssets.join(', ')}`,
    )
}

console.info(`[extension] built ${dist}`)
