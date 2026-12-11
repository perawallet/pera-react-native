/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import {
    lineColumnAt,
    maskCommentsAndStrings,
} from './native-migration-source.js'
import type { NativeLanguage } from './native-migration-source.js'

export type NativeDeleteKind =
    | 'keychain-delete'
    | 'file-removal'
    | 'keystore-entry-delete'
    | 'shared-prefs-delete'
    | 'database-delete'
    | 'wiper-outside-bridge'
    | 'wipe-without-proof'
    | 'entry-without-proof'

export interface NativeDeleteFinding {
    /** 1-based. */
    line: number
    /** 1-based. */
    column: number
    kind: NativeDeleteKind
}

export const WIPER_FILES: readonly string[] = [
    'LegacyDataWiper.swift',
    'LegacyDataWiper.kt',
]
export const BRIDGE_FILES: readonly string[] = [
    'LegacyMigrationModule.swift',
    'LegacyMigrationModule.kt',
]
export const GATED_WIPER_ENTRIES: readonly string[] = [
    'wipeMigrated',
    'wipeOrphanedSecrets',
]
// Delete all data: the owner discards every secret, so no gate proof exists to pass.
export const DISCARD_WIPER_ENTRY = 'forceClear'

const SIMULATOR_ONLY =
    'reached only through `MigrationSimulator`, whose bridge entries refuse the production app before seeding'

// The simulator ships with the module and replaces the legacy stores with
// fixtures, so each of its deletes is a named site, never a skipped folder.
export const NATIVE_DELETE_ALLOWLIST: readonly {
    file: string
    function: string
    reason: string
}[] = [
    {
        file: 'LegacyKeychainAccessGroup.swift',
        function: 'defaultAccessGroup',
        reason: 'deletes only the throwaway probe item it adds to read the access group back',
    },
    {
        file: 'MigrationSimulator.swift',
        function: 'deleteStoreFiles',
        reason: `clears the legacy store files before seeding fixtures; ${SIMULATOR_ONLY}`,
    },
    {
        file: 'KeychainFixture.swift',
        function: 'delete',
        reason: `removes the seeded account key for the \`missing\` key fault; ${SIMULATOR_ONLY}`,
    },
    {
        file: 'KeychainFixture.swift',
        function: 'write',
        reason: `deletes the item it re-adds, so a reseed replaces it; ${SIMULATOR_ONLY}`,
    },
    {
        file: 'AesKeystoreEncryptor.kt',
        function: 'deleteKey',
        reason: `drops the fixture AES key for the \`missing\` and \`invalidated\` keystore faults; ${SIMULATOR_ONLY}`,
    },
    {
        file: 'FixturesSharedPrefs.kt',
        function: 'applyAuthState',
        reason: `resets the auth-state keys a previous seed left; ${SIMULATOR_ONLY}`,
    },
]

const WIPER_REMEDIATION =
    'Delete only inside `LegacyDataWiper`, through an entry point whose first parameter is `proved: Int`, called from `LegacyMigrationModule` with `proved`.'

export const NATIVE_DELETE_MESSAGES: Record<NativeDeleteKind, string> = {
    'keychain-delete': `\`SecItemDelete\` deletes a Keychain secret without the verified-delete gate. ${WIPER_REMEDIATION}`,
    'file-removal': `\`removeItem(at:)\` removes a legacy store without the verified-delete gate. ${WIPER_REMEDIATION}`,
    'keystore-entry-delete': `\`KeyStore.deleteEntry\` deletes a keystore key without the verified-delete gate. ${WIPER_REMEDIATION}`,
    'shared-prefs-delete': `Clearing or removing from a SharedPreferences editor deletes legacy settings without the verified-delete gate. ${WIPER_REMEDIATION}`,
    'database-delete': `Deleting a legacy database file skips the verified-delete gate. ${WIPER_REMEDIATION}`,
    'wiper-outside-bridge':
        "`LegacyDataWiper` is driven only by `LegacyMigrationModule`, which passes the gate's `proved`. Add an entry point to the wiper and call it from there.",
    'wipe-without-proof':
        "A gated wipe must be called with the gate's `proved` as its first argument (Swift `proved: proved`, Kotlin `proved`), never a literal or another value.",
    'entry-without-proof':
        'A wiper entry point other than `forceClear` must take `proved: Int` as its first parameter and reject a negative value, so a caller outside the gate has nothing to pass. Make it private if it is only a helper.',
}

const SWIFT_DELETES: readonly {
    pattern: RegExp
    kind: NativeDeleteKind
}[] = [
    { pattern: /\bSecItemDelete\s*\(/g, kind: 'keychain-delete' },
    {
        pattern: /\.removeItem\s*\(\s*(?:at|atPath)\s*:/g,
        kind: 'file-removal',
    },
]

const NESTED_PARENS = String.raw`\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)`
const KOTLIN_DELETES: readonly {
    pattern: RegExp
    kind: NativeDeleteKind
}[] = [
    { pattern: /\.deleteEntry\s*\(/g, kind: 'keystore-entry-delete' },
    // Not a `fun deleteDatabase(` declaration.
    { pattern: /(?<!\bfun\s+)\bdeleteDatabase\s*\(/g, kind: 'database-delete' },
    {
        pattern: new RegExp(
            String.raw`getDatabasePath\s*${NESTED_PARENS}\s*\.\s*delete(?:Recursively)?\s*\(`,
            'g',
        ),
        kind: 'database-delete',
    },
]

const SWIFT_FUNCTION = /\bfunc\s+(\w+)\s*(?:<[^>]*>)?\s*\(/g
const KOTLIN_FUNCTION =
    /\bfun\s+(?:<[^>]*>\s*)?(?:[\w.?]+(?:<[^>]*>)?\.)?(\w+)\s*\(/g
const SWIFT_PROOF_PARAMETER = /^\s*(?:_\s+)?proved\s*:\s*Int\b/
const KOTLIN_PROOF_PARAMETER = /^\s*proved\s*:\s*Int\b/

const matchingDelimiter = (
    masked: string,
    open: number,
    openChar: string,
    closeChar: string,
): number => {
    let depth = 0
    for (let i = open; i < masked.length; i++) {
        const ch = masked.charAt(i)
        if (ch === openChar) depth++
        else if (ch === closeChar && --depth === 0) return i
    }
    return -1
}

interface FunctionSpan {
    name: string
    /** Index of the declaration keyword. */
    start: number
    /** Index of the `(` opening the parameter list. */
    parameters: number
    /**
     * A brace-matched body, or an `=` expression body ending where a line is
     * indented no deeper than the declaration. Undefined for a requirement.
     */
    body?: { open: number; close: number }
}

const indentOf = (masked: string, lineStart: number): number => {
    let i = lineStart
    while (masked.charAt(i) === ' ' || masked.charAt(i) === '\t') i++
    return i - lineStart
}

const expressionBodyEnd = (masked: string, start: number, from: number) => {
    const declarationIndent = indentOf(
        masked,
        masked.lastIndexOf('\n', start) + 1,
    )
    let lineStart = masked.indexOf('\n', from)
    while (lineStart !== -1) {
        lineStart++
        const lineEnd = masked.indexOf('\n', lineStart)
        const line = masked.slice(
            lineStart,
            lineEnd === -1 ? undefined : lineEnd,
        )
        if (
            line.trim() !== '' &&
            indentOf(masked, lineStart) <= declarationIndent
        ) {
            return lineStart
        }
        lineStart = lineEnd
    }
    return masked.length
}

const functionSpans = (
    masked: string,
    language: NativeLanguage,
): FunctionSpan[] => {
    const spans: FunctionSpan[] = []
    const pattern = new RegExp(
        (language === 'swift' ? SWIFT_FUNCTION : KOTLIN_FUNCTION).source,
        'g',
    )
    for (const match of masked.matchAll(pattern)) {
        const parameters = match.index + match[0].length - 1
        const closeParameters = matchingDelimiter(masked, parameters, '(', ')')
        const span: FunctionSpan = {
            name: match[1] ?? '',
            start: match.index,
            parameters,
        }
        if (closeParameters !== -1) {
            const header = /[^{};=]*\{/y
            header.lastIndex = closeParameters + 1
            if (header.exec(masked) !== null) {
                const open = header.lastIndex - 1
                const close = matchingDelimiter(masked, open, '{', '}')
                if (close !== -1) span.body = { open, close }
            } else {
                const expression = /[^{};=]*=(?!=)/y
                expression.lastIndex = closeParameters + 1
                if (expression.exec(masked) !== null) {
                    const open = expression.lastIndex - 1
                    span.body = {
                        open,
                        close: expressionBodyEnd(masked, match.index, open),
                    }
                }
            }
        }
        spans.push(span)
    }
    return spans
}

const innermostSpan = (
    spans: readonly FunctionSpan[],
    index: number,
): FunctionSpan | undefined => {
    let found: FunctionSpan | undefined
    for (const span of spans) {
        if (
            span.body !== undefined &&
            span.body.open < index &&
            index < span.body.close &&
            (found?.body === undefined || span.body.open > found.body.open)
        ) {
            found = span
        }
    }
    return found
}

/** The innermost `func`/`fun` whose brace-matched body holds `index`. `masked` must be masked text. */
export const enclosingFunctionName = (
    masked: string,
    index: number,
    language: NativeLanguage,
): string | undefined =>
    innermostSpan(functionSpans(masked, language), index)?.name

const firstArgument = (masked: string, open: number): string => {
    const close = matchingDelimiter(masked, open, '(', ')')
    const end = close === -1 ? masked.length : close
    let depth = 0
    for (let i = open + 1; i < end; i++) {
        const ch = masked.charAt(i)
        if (ch === '(' || ch === '[' || ch === '{') depth++
        else if (ch === ')' || ch === ']' || ch === '}') depth--
        else if (ch === ',' && depth === 0) {
            return masked
                .slice(open + 1, i)
                .replace(/\s+/g, ' ')
                .trim()
        }
    }
    return masked
        .slice(open + 1, end)
        .replace(/\s+/g, ' ')
        .trim()
}

// An `.edit()` chain, or a lambda it hands to `apply`/`run`/`let`, that ends in `clear` or `remove`.
const editorChainDeletes = (masked: string, from: number): boolean => {
    const DELETE_CALL = /\b(?:clear|remove)\s*\(/
    let i = from
    for (;;) {
        const next = /\s*\??\.\s*(\w+)\s*/y
        next.lastIndex = i
        const segment = next.exec(masked)
        if (segment === null) return false
        if (segment[1] === 'clear' || segment[1] === 'remove') return true
        i = next.lastIndex
        if (masked.charAt(i) === '(') {
            const close = matchingDelimiter(masked, i, '(', ')')
            if (close === -1) return false
            i = close + 1
        }
        const lambda = /\s*\{/y
        lambda.lastIndex = i
        if (lambda.exec(masked) !== null) {
            const open = lambda.lastIndex - 1
            const close = matchingDelimiter(masked, open, '{', '}')
            if (close === -1) return false
            if (DELETE_CALL.test(masked.slice(open, close))) return true
            i = close + 1
        }
    }
}

const sharedPrefsDeletes = (
    masked: string,
    spans: readonly FunctionSpan[],
): number[] => {
    const hits: number[] = []

    for (const match of masked.matchAll(/\.edit\s*\(\s*\)/g)) {
        if (editorChainDeletes(masked, match.index + match[0].length)) {
            hits.push(match.index)
        }
    }

    for (const match of masked.matchAll(/\bedit\s*(?:\([^()]*\))?\s*\{/g)) {
        const open = match.index + match[0].length - 1
        const close = matchingDelimiter(masked, open, '{', '}')
        if (
            close !== -1 &&
            /\b(?:clear|remove)\s*\(/.test(masked.slice(open, close))
        ) {
            hits.push(match.index)
        }
    }

    const assigned =
        /\b(?:val|var)\s+(\w+)\s*(?::[^=\n]+)?=\s*[^\n;]*\.edit\s*\(\s*\)\s*(?=[;\n]|$)/g
    for (const match of masked.matchAll(assigned)) {
        const name = match[1] ?? ''
        const uses = new RegExp(
            String.raw`\b${name}\s*\.\s*(?:clear|remove)\s*\(`,
            'g',
        )
        const from = match.index + match[0].length
        const end =
            innermostSpan(spans, match.index)?.body?.close ?? masked.length
        for (const use of masked.slice(from, end).matchAll(uses)) {
            hits.push(from + use.index)
        }
    }
    return hits
}

const wiperEntryFindings = (
    masked: string,
    language: NativeLanguage,
): number[] => {
    const proofParameter =
        language === 'swift' ? SWIFT_PROOF_PARAMETER : KOTLIN_PROOF_PARAMETER
    const hits: number[] = []
    const spans = functionSpans(masked, language)
    for (const span of spans) {
        // Only a function declared inside another function's body is a local
        // helper; members of a companion object or nested type are entry points.
        if (
            innermostSpan(spans, span.start) !== undefined ||
            span.name === DISCARD_WIPER_ENTRY
        ) {
            continue
        }
        const lineStart = masked.lastIndexOf('\n', span.start) + 1
        if (
            /\b(?:private|fileprivate)\b/.test(
                masked.slice(lineStart, span.start),
            )
        ) {
            continue
        }
        const close = matchingDelimiter(masked, span.parameters, '(', ')')
        const parameters = masked.slice(
            span.parameters + 1,
            close === -1 ? masked.length : close,
        )
        if (!proofParameter.test(parameters)) hits.push(span.start)
    }
    return hits
}

/**
 * Sorted by line, then column. `fileName` is a basename; it picks the file's
 * role (wiper, bridge, anything else). `text` is unmasked source.
 */
export const findNativeSecretDeletes = (
    text: string,
    language: NativeLanguage,
    fileName: string,
): NativeDeleteFinding[] => {
    const masked = maskCommentsAndStrings(text)
    const hits: { index: number; kind: NativeDeleteKind }[] = []

    const isWiper = WIPER_FILES.includes(fileName)
    if (isWiper) {
        for (const index of wiperEntryFindings(masked, language)) {
            hits.push({ index, kind: 'entry-without-proof' })
        }
    }

    const allowed = new Set(
        NATIVE_DELETE_ALLOWLIST.filter(entry => entry.file === fileName).map(
            entry => entry.function,
        ),
    )
    const functionName = (index: number): string | undefined =>
        enclosingFunctionName(masked, index, language)
    // A delete in the wiper must sit in a function body the entry check covers;
    // one in an initializer, a computed property or a stored closure runs on
    // construction, before any `proved` is checked.
    const isChecked = (index: number): boolean =>
        isWiper
            ? functionName(index) === undefined
            : !allowed.has(functionName(index) ?? '')

    for (const { pattern, kind } of language === 'swift'
        ? SWIFT_DELETES
        : KOTLIN_DELETES) {
        for (const match of masked.matchAll(new RegExp(pattern.source, 'g'))) {
            if (isChecked(match.index)) hits.push({ index: match.index, kind })
        }
    }
    if (language === 'kotlin') {
        for (const index of sharedPrefsDeletes(
            masked,
            functionSpans(masked, language),
        )) {
            if (isChecked(index)) {
                hits.push({ index, kind: 'shared-prefs-delete' })
            }
        }
    }

    if (!isWiper) {
        if (!BRIDGE_FILES.includes(fileName)) {
            for (const match of masked.matchAll(/\bLegacyDataWiper\b/g)) {
                hits.push({ index: match.index, kind: 'wiper-outside-bridge' })
            }
        }

        // Every entry the wiper exposes takes the proof, so any method called
        // straight on a `LegacyDataWiper(...)` counts, not just the known names.
        const calls = new Map<number, number>()
        const entries = GATED_WIPER_ENTRIES.join('|')
        for (const match of masked.matchAll(
            new RegExp(String.raw`\.\s*(?:${entries})\s*\(`, 'g'),
        )) {
            calls.set(match.index, match.index + match[0].length - 1)
        }
        for (const match of masked.matchAll(
            new RegExp(
                String.raw`(\bLegacyDataWiper\s*${NESTED_PARENS}\s*\??)(\.\s*(\w+)\s*\()`,
                'g',
            ),
        )) {
            if (match[3] === DISCARD_WIPER_ENTRY) continue
            const dot = match.index + (match[1]?.length ?? 0)
            calls.set(dot, match.index + match[0].length - 1)
        }
        const expected = language === 'swift' ? 'proved: proved' : 'proved'
        for (const [index, open] of calls) {
            const argument = firstArgument(masked, open)
            const named =
                language === 'kotlin'
                    ? argument.replace(/^proved\s*=\s*/, '')
                    : argument
            if (named !== expected) {
                hits.push({ index, kind: 'wipe-without-proof' })
            }
        }
    }

    const findings = hits.map(({ index, kind }) => ({
        ...lineColumnAt(masked, index),
        kind,
    }))
    return findings
        .filter(
            (finding, i) =>
                findings.findIndex(
                    other =>
                        other.line === finding.line &&
                        other.column === finding.column &&
                        other.kind === finding.kind,
                ) === i,
        )
        .sort((a, b) => a.line - b.line || a.column - b.column)
}
