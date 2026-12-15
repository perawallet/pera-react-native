/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { defineConfig } from 'lanekeep'

import amountTypes from './lanekeep/rules/amount-types.js'
import catalogVersions from './lanekeep/rules/catalog-versions.js'
import conformanceWorkflowPaths from './lanekeep/rules/conformance-workflow-paths.js'
import copyrightHeader from './lanekeep/rules/copyright-header.js'
import domSpecEnvironment from './lanekeep/rules/dom-spec-environment.js'
import errorParamsMatchCopy from './lanekeep/rules/error-params-match-copy.js'
import localeKeyParity from './lanekeep/rules/locale-key-parity.js'
import localePlaceholderSuffix from './lanekeep/rules/locale-placeholder-suffix.js'
import migrationHasSpec from './lanekeep/rules/migration-has-spec.js'
import nativeExactPins from './lanekeep/rules/native-exact-pins.js'
import noAlgorandAccountVocabulary from './lanekeep/rules/no-algorand-account-vocabulary.js'
import noAlgorandTermsInChainNeutralPackages from './lanekeep/rules/no-algorand-terms-in-chain-neutral-packages.js'
import noAssertionlessTest from './lanekeep/rules/no-assertionless-test.js'
import noChainIdentityInSharedPackages from './lanekeep/rules/no-chain-identity-in-shared-packages.js'
import noChainPackageImports from './lanekeep/rules/no-chain-package-imports.js'
import noChromeImportsOutsideWeb from './lanekeep/rules/no-chrome-imports-outside-web.js'
import noColorLiteralsOutsideTheme from './lanekeep/rules/no-color-literals-outside-theme.js'
import noCrossProtocolImports from './lanekeep/rules/no-cross-protocol-imports.js'
import noDeepModuleImports from './lanekeep/rules/no-deep-module-imports.js'
import noAlgorandChainInApp from './lanekeep/rules/no-algorand-chain-in-app.js'
import noEmptyStyleObjects from './lanekeep/rules/no-empty-style-objects.js'
import noRawErrorToast from './lanekeep/rules/no-raw-error-toast.js'
import i18nKeyExists from './lanekeep/rules/i18n-key-exists.js'
import noI18nIntegritySuppressions from './lanekeep/rules/no-i18n-integrity-suppressions.js'
import noDirectNativeSecretDelete from './lanekeep/rules/no-direct-native-secret-delete.js'
import noKeystoreMetaPackage from './lanekeep/rules/no-keystore-meta-package.js'
import noLegacyNetworkBridge from './lanekeep/rules/no-legacy-network-bridge.js'
import noModuleComponentSpecs from './lanekeep/rules/no-module-component-specs.js'
import noNumericSizes from './lanekeep/rules/no-numeric-sizes.js'
import noPrimitiveRnComponents from './lanekeep/rules/no-primitive-rn-components.js'
import noPrimitiveRetest from './lanekeep/rules/no-primitive-retest.js'
import noReactNativeImportsInPackages from './lanekeep/rules/no-react-native-imports-in-packages.js'
import noRetiredQuantumCustody from './lanekeep/rules/no-retired-quantum-custody.js'
import noSecretInLogs from './lanekeep/rules/no-secret-in-logs.js'
import noSecretStrings from './lanekeep/rules/no-secret-strings.js'
import noSnapshotTests from './lanekeep/rules/no-snapshot-tests.js'
import noSplitSentences from './lanekeep/rules/no-split-sentences.js'
import noSwallowedNativeMigrationErrors from './lanekeep/rules/no-swallowed-native-migration-errors.js'
import noTypographyInStyles from './lanekeep/rules/no-typography-in-styles.js'
import noUnusedStyleKeys from './lanekeep/rules/no-unused-style-keys.js'
import noUnusedTranslationKeys from './lanekeep/rules/no-unused-translation-keys.js'
import noWcImportsInConnectionsModule from './lanekeep/rules/no-wc-imports-in-connections-module.js'
import noWorkItemRefs from './lanekeep/rules/no-work-item-refs.js'
import noWorkspaceRequireInTests from './lanekeep/rules/no-workspace-require-in-tests.js'
import persistedQuerySerializable from './lanekeep/rules/persisted-query-serializable.js'
import pqLibrarySeam from './lanekeep/rules/pq-library-seam.js'
import secp256k1LibrarySeam from './lanekeep/rules/secp256k1-library-seam.js'
import secretBufferZeroed from './lanekeep/rules/secret-buffer-zeroed.js'
import shippedMigrationsUnchanged from './lanekeep/rules/shipped-migrations-unchanged.js'
import singleCopyPackages from './lanekeep/rules/single-copy-packages.js'
import specFileSuffix from './lanekeep/rules/spec-file-suffix.js'
import specImportsOwnSrc from './lanekeep/rules/spec-imports-own-src.js'
import storeInWipeRegistry from './lanekeep/rules/store-in-wipe-registry.js'
import storeMigrationFixtures from './lanekeep/rules/store-migration-fixtures.js'
import submissionSeam from './lanekeep/rules/submission-seam.js'
import translationKeyExists from './lanekeep/rules/translation-key-exists.js'
import vitestPoolConfig from './lanekeep/rules/vitest-pool-config.js'

export default defineConfig({
    // Every TS/JS file in the repo, plus Python (the e2e harness). A rule about
    // shipped source narrows itself with lanekeep/shared/scope.ts; the
    // repo-wide rules need tests and tooling in view. pnpm-workspace.yaml is
    // here only as the anchor of catalog-versions, single-copy-packages and
    // shipped-migrations-unchanged; they read the manifests, the lockfile and
    // migrations.lock from beside it. no-swallowed-native-migration-errors reads
    // the native migration sources from beside it too.
    include: ['**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,py}', 'pnpm-workspace.yaml'],
    // lanekeep also skips gitignored files on top of the excludes below, so a generated
    // file like packages/config/src/generated-env.ts can match `include` and still never
    // appear here — expected, not a glob bug.
    exclude: [
        '**/node_modules/**',
        '**/dist/**',
        '**/build/**',
        '**/coverage/**',
        '**/.expo/**',
        'apps/mobile/ios/**',
        'apps/mobile/android/**',
        // They break the rules on purpose; each spec runs them with its own
        // config.
        'lanekeep/__tests__/fixtures/**',
        'lanekeep/__tests__/scratch-*/**',
        // Worktrees are full repo copies, hidden only by a local
        // .git/info/exclude.
        '.claude/**',
    ],
    // The per-rule budget is a MAXIMUM over every file in the corpus, not an
    // average like the global budget — one slow file trips it regardless of
    // how fast every other file runs. It has to clear the worst single file on
    // a loaded CI runner, not just a warm dev machine, while still catching a
    // rule that goes quadratic (which would blow well past this ceiling, not
    // graze it). The global budget already covers a rule that's merely slow
    // across the whole run.
    // CI runners take about 2.5x local wall time, and the full tree already runs ~55s there.
    timeouts: { rule: 1000, global: 120000 },
    // Every existing exception is a single line with a reason; a whole-file
    // directive would silence rules nobody reviewed it against.
    suppressions: { forbidFileScope: true },
    namespaces: ['pera'],
    rules: [
        noPrimitiveRnComponents,
        noChromeImportsOutsideWeb,
        noReactNativeImportsInPackages,
        noCrossProtocolImports,
        noWcImportsInConnectionsModule,
        noChainIdentityInSharedPackages,
        noChainPackageImports,
        noLegacyNetworkBridge,
        noAlgorandChainInApp,
        noAlgorandAccountVocabulary,
        noAlgorandTermsInChainNeutralPackages,
        noDeepModuleImports,
        noTypographyInStyles,
        noEmptyStyleObjects,
        noNumericSizes,
        noColorLiteralsOutsideTheme,
        noRawErrorToast,
        i18nKeyExists,
        errorParamsMatchCopy,
        noUnusedStyleKeys,
        copyrightHeader,
        noWorkItemRefs,
        localeKeyParity,
        translationKeyExists,
        noUnusedTranslationKeys,
        noSplitSentences,
        noI18nIntegritySuppressions,
        pqLibrarySeam,
        secp256k1LibrarySeam,
        submissionSeam,
        noKeystoreMetaPackage,
        noRetiredQuantumCustody,
        specFileSuffix,
        localePlaceholderSuffix,
        noSnapshotTests,
        noAssertionlessTest,
        noModuleComponentSpecs,
        noPrimitiveRetest,
        domSpecEnvironment,
        noWorkspaceRequireInTests,
        vitestPoolConfig,
        specImportsOwnSrc,
        amountTypes,
        noSecretInLogs,
        secretBufferZeroed,
        noSecretStrings,
        conformanceWorkflowPaths,
        nativeExactPins,
        catalogVersions,
        singleCopyPackages,
        storeInWipeRegistry,
        storeMigrationFixtures,
        persistedQuerySerializable,
        noDirectNativeSecretDelete,
        shippedMigrationsUnchanged,
        migrationHasSpec,
        noSwallowedNativeMigrationErrors,
    ],
})
