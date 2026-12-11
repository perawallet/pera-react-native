/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

// Rules run inside lanekeep's own runtime, so nothing here imports node:*.
// lanekeep has no Swift or Kotlin grammar, so this scans masked text.

export type NativeLanguage = 'swift' | 'kotlin'

export type SwallowKind =
    | 'try-optional'
    | 'empty-catch'
    | 'catch-returns-empty'
    | 'or-empty-on-read'
    | 'missing-reason'

export interface SwallowFinding {
    /** 1-based. */
    line: number
    /** 1-based. */
    column: number
    kind: SwallowKind
}

export const ALLOW_SWALLOW_MARKER = 'allow-swallow:'

export const NATIVE_MIGRATION_ROOTS: readonly {
    dir: string
    language: NativeLanguage
    extension: string
}[] = [
    {
        dir: 'apps/mobile/native-modules/migration/ios',
        language: 'swift',
        extension: '.swift',
    },
    {
        dir: 'apps/mobile/native-modules/migration/android/src/main',
        language: 'kotlin',
        extension: '.kt',
    },
]

const EXCLUDED_SEGMENTS: readonly string[] = [
    'fixtures',
    '__tests__',
    '__fixtures__',
]
const SIMULATORS: readonly string[] = [
    'MigrationSimulator.swift',
    'MigrationSimulator.kt',
]

export const isExcludedNativeFile = (path: string): boolean => {
    const segments = path.split('/')
    const base = segments[segments.length - 1] ?? ''
    return (
        base.includes('Fixture') ||
        SIMULATORS.includes(base) ||
        segments
            .slice(0, -1)
            .some(segment => EXCLUDED_SEGMENTS.includes(segment))
    )
}

export const SWALLOW_MESSAGES: Record<SwallowKind, string> = {
    'try-optional':
        '`try?` turns a failed read into nil. Use do/catch and return `.failed(reason)`, rethrow, or add `// allow-swallow: <why>` on this line if the read is genuinely optional.',
    'empty-catch':
        'an empty catch hides the failure. Return `.failed(reason)` (Kotlin `failedRead(place, e)`), rethrow, or add `// allow-swallow: <why>` on this line if the failure cannot matter.',
    'catch-returns-empty':
        'a catch-all that returns null or an empty collection reports a failed read as nothing there. Return `.failed(reason)` (Kotlin `failedRead(place, e)`), rethrow, or add `// allow-swallow: <why>` on this line.',
    'or-empty-on-read':
        'defaulting a reader result to empty reports a failed read as nothing there. Keep the read status (Kotlin `failedRead(place, e)`), or add `// allow-swallow: <why>` on this line.',
    'missing-reason':
        '`// allow-swallow:` needs a reason after the colon, saying why this failure may be dropped.',
}

// One alternation, so the leftmost opener wins: a `//` inside a string and a
// quote inside a comment each stay inert.
const MASKED_SPAN =
    /\/\/[^\n]*|\/\*[\s\S]*?\*\/|(#+)"[\s\S]*?"\1|"""(?:\\[\s\S]|[^\\])*?"""|"(?:\\.|[^"\\\n])*"|'(?:\\u[0-9a-fA-F]{4}|\\.|[^'\\\n])'/g

const LINE_MARKER = new RegExp(`^//\\s*${ALLOW_SWALLOW_MARKER}([^\\r\\n]*)`)

const blank = (text: string): string => text.replace(/[^\n]/g, ' ')

/** Same length and newlines as `text`, with comments and string contents blanked and quotes kept. */
export const maskCommentsAndStrings = (text: string): string =>
    text.replace(MASKED_SPAN, span => {
        if (span.startsWith('//') || span.startsWith('/*')) return blank(span)
        const hashes = /^#*/.exec(span)?.[0].length ?? 0
        const quotes = span.startsWith('"""', hashes) ? 3 : 1
        const open = hashes + quotes
        const close = quotes + hashes
        return (
            span.slice(0, open) +
            blank(span.slice(open, span.length - close)) +
            span.slice(span.length - close)
        )
    })

const EMPTY_COLLECTION =
    '(?:emptyList|emptyMap|emptySet|emptyArray|emptySequence|listOf|mapOf|setOf|arrayOf|mutableListOf|mutableMapOf|mutableSetOf)\\s*(?:<[^()]*>)?\\s*\\(\\s*\\)'
const KOTLIN_EMPTY = `(?:null\\b|${EMPTY_COLLECTION})`
const KOTLIN_RETURNS_EMPTY = new RegExp(
    `\\breturn(?:@\\w+)?\\s+${KOTLIN_EMPTY}(?![\\w.])`,
)
const KOTLIN_LAST_LINE_EMPTY = new RegExp(`^${KOTLIN_EMPTY};?$`)
const SWIFT_RETURNS_EMPTY = /\breturn\s+(?:nil\b|\[\s*:?\s*\])(?![\w.[])/

const KOTLIN_OR_EMPTY = new RegExp(
    `\\.orEmpty\\s*\\(\\s*\\)|\\?:\\s*${EMPTY_COLLECTION}(?![\\w.])`,
    'g',
)
const READER_RESULT =
    /valueOrNull\s*\(\s*\)|\b(?:read|load)\w*\s*\(|\bget[A-Z]\w*\s*\(|\b\w+Read\b/

const KOTLIN_CATCH_HEADER = /\s*\(\s*\w+\s*:\s*([\w.]+)\s*\)\s*\{/y
const SWIFT_CATCH_HEADER = /([^{};]*)\{/y
const KOTLIN_CATCH_ALL = ['Throwable', 'Exception']
const SWIFT_CATCH_ALL = /^(?:let\s+\w+)?$/

const matchingBrace = (masked: string, open: number): number => {
    let depth = 0
    for (let i = open; i < masked.length; i++) {
        const ch = masked.charAt(i)
        if (ch === '{') depth++
        else if (ch === '}' && --depth === 0) return i
    }
    return -1
}

interface CatchClause {
    body: string
    isCatchAll: boolean
}

const readCatch = (
    masked: string,
    after: number,
    language: NativeLanguage,
): CatchClause | undefined => {
    const header =
        language === 'swift' ? SWIFT_CATCH_HEADER : KOTLIN_CATCH_HEADER
    header.lastIndex = after
    const match = header.exec(masked)
    if (match === null) return undefined
    const open = after + match[0].length - 1
    const close = matchingBrace(masked, open)
    if (close === -1) return undefined
    const captured = match[1] ?? ''
    const isCatchAll =
        language === 'swift'
            ? SWIFT_CATCH_ALL.test(captured.trim())
            : KOTLIN_CATCH_ALL.includes(captured.split('.').pop() ?? '')
    return { body: masked.slice(open + 1, close), isCatchAll }
}

const returnsEmpty = (body: string, language: NativeLanguage): boolean => {
    if (language === 'swift') return SWIFT_RETURNS_EMPTY.test(body)
    if (KOTLIN_RETURNS_EMPTY.test(body)) return true
    const lines = body.split('\n').filter(line => line.trim() !== '')
    return KOTLIN_LAST_LINE_EMPTY.test((lines[lines.length - 1] ?? '').trim())
}

/** Sorted by line, then column. A finding with an `allow-swallow:` reason on its line is dropped. */
export const findSwallowedErrors = (
    text: string,
    language: NativeLanguage,
): SwallowFinding[] => {
    const masked = maskCommentsAndStrings(text)
    const lineStarts = [0]
    for (let i = 0; i < masked.length; i++) {
        if (masked.charAt(i) === '\n') lineStarts.push(i + 1)
    }
    const locate = (index: number): { line: number; column: number } => {
        let low = 0
        let high = lineStarts.length - 1
        while (low < high) {
            const mid = (low + high + 1) >> 1
            if ((lineStarts[mid] ?? 0) <= index) low = mid
            else high = mid - 1
        }
        return { line: low + 1, column: index - (lineStarts[low] ?? 0) + 1 }
    }

    // Matched against real line comments only, so a marker inside a string
    // literal does not suppress a finding.
    const reasons = new Map<number, string>()
    for (const match of text.matchAll(MASKED_SPAN)) {
        if (!match[0].startsWith('//')) continue
        const marker = LINE_MARKER.exec(match[0])
        if (marker !== null) {
            reasons.set(locate(match.index).line, marker[1] ?? '')
        }
    }

    const hits: { index: number; kind: SwallowKind }[] = []

    if (language === 'swift') {
        for (const match of masked.matchAll(/\btry\?/g)) {
            hits.push({ index: match.index, kind: 'try-optional' })
        }
    }

    for (const match of masked.matchAll(/\bcatch\b/g)) {
        const clause = readCatch(masked, match.index + 5, language)
        if (clause === undefined) continue
        if (clause.body.trim() === '') {
            hits.push({ index: match.index, kind: 'empty-catch' })
        } else if (clause.isCatchAll && returnsEmpty(clause.body, language)) {
            hits.push({ index: match.index, kind: 'catch-returns-empty' })
        }
    }

    if (language === 'kotlin') {
        for (const match of masked.matchAll(KOTLIN_OR_EMPTY)) {
            const lineStart =
                lineStarts[locate(match.index).line - 1] ?? match.index
            if (READER_RESULT.test(masked.slice(lineStart, match.index))) {
                hits.push({ index: match.index, kind: 'or-empty-on-read' })
            }
        }
    }

    const findings: SwallowFinding[] = []
    for (const { index, kind } of hits) {
        const { line, column } = locate(index)
        const reason = reasons.get(line)
        if (reason === undefined) {
            findings.push({ line, column, kind })
        } else if (!/\p{L}/u.test(reason)) {
            findings.push({ line, column, kind: 'missing-reason' })
        }
    }
    return findings
        .filter(
            (finding, i) =>
                findings.findIndex(
                    other =>
                        other.line === finding.line &&
                        other.column === finding.column,
                ) === i,
        )
        .sort((a, b) => a.line - b.line || a.column - b.column)
}

/**
 * Paths relative to the anchor's directory, sorted. `listDir` marks a
 * directory with a trailing slash.
 */
export const nativeMigrationFiles = (
    listDir: (dir: string) => readonly string[] | undefined,
): { path: string; language: NativeLanguage }[] => {
    const found: { path: string; language: NativeLanguage }[] = []
    const walk = (
        dir: string,
        language: NativeLanguage,
        extension: string,
    ): void => {
        for (const name of [...(listDir(dir) ?? [])].sort()) {
            const path = `${dir}/${name.replace(/\/$/, '')}`
            if (name.endsWith('/')) {
                if (!EXCLUDED_SEGMENTS.includes(name.slice(0, -1))) {
                    walk(path, language, extension)
                }
            } else if (
                name.endsWith(extension) &&
                !isExcludedNativeFile(path)
            ) {
                found.push({ path, language })
            }
        }
    }
    for (const { dir, language, extension } of NATIVE_MIGRATION_ROOTS) {
        walk(dir, language, extension)
    }
    return found.sort((a, b) => a.path.localeCompare(b.path))
}
