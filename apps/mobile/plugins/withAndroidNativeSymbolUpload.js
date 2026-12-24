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
const { withAppBuildGradle } = require('expo/config-plugins');

/**
 * @type {import('expo/config-plugins').ConfigPlugin}
 *
 * Prepares the native symbols of Android release builds, so native (`.so`)
 * crashes have readable frames. For Crashlytics it enables the symbol upload
 * task and picks the libraries it reads; no Gradle build runs that task by
 * itself, the Android lanes in fastlane/Fastfile do, on CI. Play gets its own
 * symbols from inside the AAB through `debugSymbolLevel 'FULL'`. The symbols
 * never reach devices.
 *
 * The libraries are the merged native libs plus the `prefab/` folders of the
 * external AARs: some AARs ship a stripped library and keep the unstripped one,
 * with the same build id, in there.
 */
const withAndroidNativeSymbolUpload = (config) => {
  return withAppBuildGradle(config, (config) => {
    if (config.modResults.language !== 'groovy') {
      throw new Error(
        '[withAndroidNativeSymbolUpload] app/build.gradle is not groovy; cannot patch native symbol config',
      );
    }
    config.modResults.contents = addNativeSymbolUpload(
      config.modResults.contents,
    );
    return config;
  });
};

// `tasks.named` stays inside `afterEvaluate`: `configureEach` or `withType` would
// add the folders before the Crashlytics plugin's own `setFrom`, which silently
// drops them. The `unstrippedNativeLibsDir` DSL option would replace the merged
// libs instead of adding to them.
const PREFAB_SYMBOL_LIBS = `// Some AARs ship a stripped library and keep the unstripped one, with the same
// build id, in prefab/. Both are read for symbols and the unstripped one wins.
afterEvaluate {
    def prefabLibs = configurations.named('releaseRuntimeClasspath').map { classpath ->
        classpath.incoming.artifactView {
            lenient(true)
            componentFilter { it instanceof org.gradle.api.artifacts.component.ModuleComponentIdentifier }
            attributes { attribute(Attribute.of('artifactType', String), 'android-prefab') }
        }.files.filter { prefab ->
            // The task fails on a folder with no library, e.g. a header-only AAR.
            def hasLibrary = false
            prefab.eachFileRecurse { hasLibrary = hasLibrary || it.name.endsWith('.so') }
            hasLibrary
        }
    }
    tasks.named('generateCrashlyticsSymbolFileRelease') {
        unstrippedNativeLibsDirs.from(prefabLibs)
    }
}
`;

function addNativeSymbolUpload(buildGradle) {
  let patched = buildGradle;

  // Idempotent: prebuild re-runs mods, and we must not inject the block twice.
  if (!patched.includes('debugSymbolLevel')) {
    const injected = [
      '            // Native debug symbols for release crash symbolication. Play reads',
      '            // them from inside the AAB. For Crashlytics this only enables the',
      '            // upload task, which the Android lanes run on CI.',
      "            ndk {\n                debugSymbolLevel 'FULL'\n            }",
      '            firebaseCrashlytics {\n                nativeSymbolUploadEnabled true\n            }',
      '',
    ]
      .map((line) => (line ? `${line}` : line))
      .join('\n');

    // Anchor inside `buildTypes { ... release { ` so only the release buildType is
    // touched, and inject immediately after the release block opens.
    patched = patched.replace(
      /(buildTypes\s*\{[\s\S]*?release\s*\{\n)/,
      (match) => `${match}${injected}\n`,
    );

    if (patched === buildGradle) {
      throw new Error(
        '[withAndroidNativeSymbolUpload] could not find the release buildType to patch',
      );
    }
  }

  // The injected `firebaseCrashlytics {}` DSL is evaluated while the `android {}`
  // block is configured, so `com.google.firebase.crashlytics` must be applied
  // BEFORE that block. @react-native-firebase/crashlytics appends the apply at
  // the END of app/build.gradle (too late), producing a "Could not find method
  // firebaseCrashlytics()" failure. Hoist it above `android {`. Idempotent.
  return addPrefabSymbolLibs(hoistCrashlyticsApply(patched));
}

function addPrefabSymbolLibs(buildGradle) {
  if (buildGradle.includes('generateCrashlyticsSymbolFileRelease')) {
    return buildGradle;
  }
  return `${buildGradle.trimEnd()}\n\n${PREFAB_SYMBOL_LIBS}`;
}

function hoistCrashlyticsApply(buildGradle) {
  const APPLY = "apply plugin: 'com.google.firebase.crashlytics'";
  // Remove every existing apply of the crashlytics plugin, wherever it sits,
  // along with any blank line it left behind (keeps the transform idempotent).
  // The trailing newline is optional (`\r?\n?`): Expo emits this apply as the
  // very last line of app/build.gradle with NO trailing newline, so requiring
  // one here would leave the original in place and duplicate the apply.
  const stripped = buildGradle.replace(
    /^[ \t]*apply plugin: ['"]com\.google\.firebase\.crashlytics['"].*\r?\n?(?:[ \t]*\r?\n)*/gm,
    '',
  );
  // Re-insert exactly one, immediately before the top-level `android {` block.
  const hoisted = stripped.replace(/^android\s*\{/m, `${APPLY}\n\nandroid {`);

  if (hoisted === stripped) {
    throw new Error(
      '[withAndroidNativeSymbolUpload] could not find `android {` to hoist the crashlytics apply',
    );
  }

  return hoisted;
}

module.exports = Object.assign(withAndroidNativeSymbolUpload, {
  addNativeSymbolUpload,
});
