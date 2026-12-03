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
const fs = require('fs');
const path = require('path');

const OVERRIDES_DIR = 'ui-overrides';

// Views only: logic stays in the shared hooks a view calls, so a brand can
// restyle a screen but never skip a guard, a PIN gate or a send check.
const VIEW_FILE = /(^|\/)([A-Z][A-Za-z0-9]*\.tsx|styles\.ts)$/;
const SHARED_ONLY = /^(app-root|bootstrap|brand|i18n|navigation|platform|theme|modules\/security)\//;

const exportNames = file =>
    [
        ...fs
            .readFileSync(file, 'utf8')
            .matchAll(/^export\s+(?:const|function|type|interface|class)\s+(\w+)/gm),
    ]
        .map(match => match[1])
        .sort();

const walk = dir =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const full = path.join(dir, entry.name);
        return entry.isDirectory() ? walk(full) : [full];
    });

const problemWith = (override, original, rel) => {
    if (!VIEW_FILE.test(rel)) {
        return 'only components (PascalCase .tsx) and styles.ts can be overridden';
    }
    if (SHARED_ONLY.test(rel)) return 'this part of the app cannot be overridden';
    if (!fs.existsSync(original)) {
        return `no src/${rel} to override; was it moved or renamed?`;
    }
    const ours = exportNames(override).join(', ');
    const theirs = exportNames(original).join(', ');
    return ours === theirs ? null : `exports ${ours} but src/${rel} exports ${theirs}`;
};

/**
 * Maps each shared file in `srcRoot` to the brand's replacement, read from
 * `<brandDir>/ui-overrides/` at the same relative path. Throws on an override
 * that is not a view, sits under shared-only code, has no shared original, or
 * exports different names: any of those would ship a silently wrong build.
 */
const collectOverrides = (brandDir, srcRoot) => {
    const root = path.join(brandDir, OVERRIDES_DIR);
    if (!fs.existsSync(root)) return new Map();

    const overrides = new Map();
    for (const override of walk(root)) {
        const rel = path.relative(root, override).split(path.sep).join('/');
        const original = path.join(srcRoot, rel);
        const problem = problemWith(override, original, rel);
        if (problem) {
            throw new Error(`Brand override ${override}: ${problem}`);
        }
        overrides.set(original, override);
    }
    return overrides;
};

// `@base/` names the shared file on purpose, so an override can wrap what it replaces.
const applyOverride = (overrides, moduleName, resolved) => {
    if (resolved?.type !== 'sourceFile' || moduleName.startsWith('@base/')) {
        return resolved;
    }
    const override = overrides.get(resolved.filePath);
    return override ? { type: 'sourceFile', filePath: override } : resolved;
};

module.exports = { applyOverride, collectOverrides, OVERRIDES_DIR };
