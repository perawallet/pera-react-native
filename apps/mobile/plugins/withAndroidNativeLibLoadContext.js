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
const { withMainApplication } = require('expo/config-plugins');

const LOAD_CALL = /^([ \t]*)loadReactNative\(this\)[ \t]*$/m;

const DESCRIBE_FUNCTION = [
  '  @Suppress("DEPRECATION")',
  '  private fun describeNativeLibInstall(): String {',
  '    val installer = runCatching {',
  '      val name = if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {',
  '        packageManager.getInstallSourceInfo(packageName).installingPackageName',
  '      } else {',
  '        packageManager.getInstallerPackageName(packageName)',
  '      }',
  '      name ?: "none"',
  '    }.getOrDefault("unknown")',
  '    val splits = runCatching {',
  '      applicationInfo.splitNames?.takeIf { it.isNotEmpty() }?.joinToString(",") ?: "none"',
  '    }.getOrDefault("unknown")',
  '    val abis = runCatching {',
  '      android.os.Build.SUPPORTED_ABIS.joinToString(",")',
  '    }.getOrDefault("unknown")',
  '    val pageSize = runCatching {',
  '      android.system.Os.sysconf(android.system.OsConstants._SC_PAGESIZE).toString()',
  '    }.getOrDefault("unknown")',
  '    val extractNativeLibs = runCatching {',
  '      ((applicationInfo.flags and android.content.pm.ApplicationInfo.FLAG_EXTRACT_NATIVE_LIBS) != 0).toString()',
  '    }.getOrDefault("unknown")',
  '    return "installer=$installer splits=$splits abis=$abis pageSize=$pageSize extractNativeLibs=$extractNativeLibs"',
  '  }',
].join('\n');

/**
 * @type {import('expo/config-plugins').ConfigPlugin}
 *
 * Crashlytics doesn't record the installer, so SoLoader's `couldn't find DSO
 * to load: libreactnative.so` can't tell a base APK installed without its
 * `config.<abi>` split (sideloads, APK extractors) from a Play install. Rethrow
 * with the install context in the message; Crashlytics isn't on the app module's compile
 * classpath, so custom keys aren't an option. MainApplication is regenerated
 * by `expo prebuild`, so this re-applies each run.
 */
const withAndroidNativeLibLoadContext = (config) =>
  withMainApplication(config, (config) => {
    if (config.modResults.language !== 'kt') {
      throw new Error(
        '[withAndroidNativeLibLoadContext] MainApplication is not Kotlin; cannot patch',
      );
    }
    config.modResults.contents = addNativeLibLoadContext(
      config.modResults.contents,
    );
    return config;
  });

/**
 * Idempotent, so repeated prebuilds don't wrap the call twice. Throws when an
 * anchor is missing so a template change fails prebuild instead of silently
 * shipping without the wrap.
 */
function addNativeLibLoadContext(mainApplication) {
  if (mainApplication.includes('describeNativeLibInstall')) {
    return mainApplication;
  }

  if (!LOAD_CALL.test(mainApplication)) {
    throw new Error(
      '[withAndroidNativeLibLoadContext] could not find loadReactNative(this) in MainApplication',
    );
  }

  const wrapped = mainApplication.replace(
    LOAD_CALL,
    (_match, indent) =>
      [
        `${indent}try {`,
        `${indent}  loadReactNative(this)`,
        `${indent}} catch (e: UnsatisfiedLinkError) {`,
        `${indent}  throw IllegalStateException("React Native native libraries failed to load: " + describeNativeLibInstall(), e)`,
        `${indent}}`,
      ].join('\n'),
  );

  const patched = wrapped.replace(/\n\}\s*$/, `\n\n${DESCRIBE_FUNCTION}\n}\n`);

  if (patched === wrapped) {
    throw new Error(
      '[withAndroidNativeLibLoadContext] could not find the MainApplication class close',
    );
  }

  return patched;
}

module.exports = Object.assign(withAndroidNativeLibLoadContext, {
  addNativeLibLoadContext,
});
