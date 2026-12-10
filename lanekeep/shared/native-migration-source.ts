/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

// Rules run inside lanekeep's own runtime, so nothing here imports node:*.
// lanekeep has no Swift or Kotlin grammar, so these rules scan masked text.

export type NativeLanguage = 'swift' | 'kotlin'

/** The native rows of "Migration code (lint scope)" in docs/MIGRATIONS.md. */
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

const LITERAL =
    /(#+)"[\s\S]*?"\1|"""(?:\\[\s\S]|[^\\])*?"""|"(?:\\.|[^"\\\n])*"|'(?:\\u[0-9a-fA-F]{4}|\\.|[^'\\\n])'/y

const blank = (text: string): string => text.replace(/[^\n]/g, ' ')

// Swift and Kotlin both nest block comments, so a non-greedy regex would stop at the inner `*/`.
const blockCommentEnd = (text: string, start: number): number => {
    let depth = 0
    let i = start
    while (i < text.length) {
        if (text.startsWith('/*', i)) {
            depth++
            i += 2
        } else if (text.startsWith('*/', i)) {
            depth--
            i += 2
            if (depth === 0) return i
        } else {
            i++
        }
    }
    return text.length
}

const maskLiteral = (span: string): string => {
    const hashes = /^#*/.exec(span)?.[0].length ?? 0
    const quotes = span.startsWith('"""', hashes) ? 3 : 1
    const open = hashes + quotes
    const close = quotes + hashes
    return (
        span.slice(0, open) +
        blank(span.slice(open, span.length - close)) +
        span.slice(span.length - close)
    )
}

/** Same length and newlines as `text`, with comments and string contents blanked and quotes kept. */
export const maskCommentsAndStrings = (text: string): string => {
    // The leftmost opener wins, so a `//` inside a string and a quote inside a
    // comment each stay inert.
    let out = ''
    let i = 0
    while (i < text.length) {
        if (text.startsWith('//', i)) {
            const newline = text.indexOf('\n', i)
            const end = newline === -1 ? text.length : newline
            out += blank(text.slice(i, end))
            i = end
            continue
        }
        if (text.startsWith('/*', i)) {
            const end = blockCommentEnd(text, i)
            out += blank(text.slice(i, end))
            i = end
            continue
        }
        LITERAL.lastIndex = i
        const literal = LITERAL.exec(text)
        if (literal === null) {
            out += text.charAt(i)
            i++
        } else {
            out += maskLiteral(literal[0])
            i += literal[0].length
        }
    }
    return out
}

/** 1-based line and column of `index` in `text`. */
export const lineColumnAt = (
    text: string,
    index: number,
): { line: number; column: number } => {
    let line = 1
    let lineStart = 0
    for (let i = 0; i < index && i < text.length; i++) {
        if (text.charAt(i) === '\n') {
            line++
            lineStart = i + 1
        }
    }
    return { line, column: index - lineStart + 1 }
}
