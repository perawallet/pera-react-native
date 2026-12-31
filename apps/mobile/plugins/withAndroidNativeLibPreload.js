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

// npm package to `System.loadLibrary` name, in the order PackageList loads them.
const PRELOADED_NATIVE_LIBS = Object.freeze({
  '@joe-p/react-native-falcon': 'falcon',
  'react-native-mmkv': 'NitroMmkv',
  'react-native-nitro-image': 'NitroImage',
  'react-native-quick-crypto': 'QuickCrypto',
  'react-native-vision-camera': 'VisionCamera',
  'react-native-vision-camera-barcode-scanner': 'VisionCameraBarcodeScanner',
});

const REACT_HOST_ANCHOR = 'override val reactHost: ReactHost by lazy {';
const CREATE_ANCHOR =
  'ApplicationLifecycleDispatcher.onApplicationCreate(this)';

const names = Object.values(PRELOADED_NATIVE_LIBS)
  .map((name) => `"${name}"`)
  .join(', ');

// Full class names keep the import block as the template wrote it.
const PRELOAD_PROPERTY = [
  'private val nativeLibPreload: Thread = kotlin.concurrent.thread(start = false, name = "NativeLibPreload") {',
  '  try {',
  '    val process = android.app.ActivityManager.RunningAppProcessInfo()',
  '    android.app.ActivityManager.getMyMemoryState(process)',
  '    if (process.importance != android.app.ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND) {',
  '      return@thread',
  '    }',
  '    val startedAt = android.os.SystemClock.elapsedRealtime()',
  `    for (name in listOf(${names})) {`,
  '      try {',
  '        System.loadLibrary(name)',
  '      } catch (e: Throwable) {',
  '        android.util.Log.w("NativeLibPreload", "Could not preload $name", e)',
  '      }',
  '    }',
  '    android.util.Log.i("NativeLibPreload", "Preload took ${android.os.SystemClock.elapsedRealtime() - startedAt} ms")',
  '  } catch (e: Throwable) {',
  '    android.util.Log.w("NativeLibPreload", "Preload failed", e)',
  '  }',
  '}',
];

/**
 * @type {import('expo/config-plugins').ConfigPlugin}
 *
 * The React host waits for the thread because these libraries register in
 * Nitro's HybridObjectRegistry, which has no lock. The thread starts after
 * `loadReactNative` since that sets up SoLoader, which fbjni classes need. It
 * loads nothing outside the foreground, so a push or boot doesn't pay for it.
 */
const withAndroidNativeLibPreload = (config) =>
  withMainApplication(config, (config) => {
    if (config.modResults.language !== 'kt') {
      throw new Error(
        '[withAndroidNativeLibPreload] MainApplication is not Kotlin; cannot patch',
      );
    }
    config.modResults.contents = addNativeLibPreload(
      config.modResults.contents,
    );
    return config;
  });

/** Idempotent. Throws when the template no longer has one of the anchors. */
function addNativeLibPreload(mainApplication) {
  if (mainApplication.includes('nativeLibPreload')) {
    return mainApplication;
  }

  const lines = mainApplication.split('\n');
  // Looked up right before each insert, so the order of the anchors in the
  // template doesn't matter.
  const lineOf = (anchor) => {
    const index = lines.findIndex((line) => line.trim() === anchor);
    if (index === -1) {
      throw new Error(
        `[withAndroidNativeLibPreload] could not find ${anchor} in MainApplication`,
      );
    }
    return index;
  };
  const indentOf = (index) => lines[index].match(/^[ \t]*/)[0];

  const host = lineOf(REACT_HOST_ANCHOR);
  const hostIndent = indentOf(host);
  lines.splice(
    host,
    1,
    ...PRELOAD_PROPERTY.map((line) => `${hostIndent}${line}`),
    '',
    lines[host],
    `${hostIndent}  nativeLibPreload.join()`,
  );

  const create = lineOf(CREATE_ANCHOR);
  lines.splice(create, 0, `${indentOf(create)}nativeLibPreload.start()`);

  return lines.join('\n');
}

module.exports = Object.assign(withAndroidNativeLibPreload, {
  addNativeLibPreload,
  PRELOADED_NATIVE_LIBS,
});
