#!/usr/bin/env node
// Fails on characters that make code read differently from what runs, in every
// tracked text file: Unicode format characters (bidi controls as in Trojan
// Source, zero-width and tag characters), blank-looking fillers, and C0
// controls. GitHub's diff warns only about the bidi ones, and a NUL makes it
// show the whole file as binary.
//
// With --ascii-since <rev>, also fails on any non-ASCII character added since
// <rev>, in file contents or names. That catches look-alike letters, such as a
// Cyrillic "a" in an identifier, URL or address. Only Markdown, translation
// catalogs and binary formats are exempt.
//
// Usage: node tools/check-hidden-chars.mjs [--ascii-since <rev>]

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

// A string, not a regex literal: oxfmt rewrites \u escapes in regex literals into
// the raw characters, which this check would then flag in itself.
const HIDDEN = new RegExp(
    '[\\p{Cf}\\u034F\\u115F\\u1160\\u180E\\u2800\\u3164\\uFFA0\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]',
    'gu',
)

// Exemptions are listed rather than code types, so a file type nobody thought of
// is still checked.
const BINARY =
    /\.(png|jpe?g|webp|gif|ico|ttf|otf|woff2?|jar|aar|jks|keystore|zip|gz|pdf)$/i
const MARKDOWN = /\.md$/
const TRANSLATION = /^apps\/mobile\/src\/i18n\/locales\/[^/]+\.json$/

const git = args =>
    execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
    })

const codepoint = s =>
    `U+${s.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`

const findings = []

for (const file of git(['ls-files', '-z']).split('\0').filter(Boolean)) {
    // By extension only: a NUL must not be a way to opt a source file out.
    if (BINARY.test(file)) continue
    let buf
    try {
        buf = readFileSync(file)
    } catch {
        continue // deleted in the working tree, or a submodule
    }
    buf.toString('utf8')
        .split('\n')
        .forEach((line, i) => {
            for (const m of line.matchAll(HIDDEN)) {
                findings.push(
                    `${file}:${i + 1}:${m.index + 1} hidden ${codepoint(m[0])}`,
                )
            }
        })
}

const sinceAt = process.argv.indexOf('--ascii-since')
if (sinceAt !== -1) {
    const since = process.argv[sinceAt + 1]
    if (!since) {
        console.error('--ascii-since needs a revision')
        process.exit(2)
    }
    for (const name of git([
        'diff',
        '--name-only',
        '-z',
        '--diff-filter=AMR',
        since,
    ]).split('\0')) {
        if (/[^\x20-\x7E]/.test(name))
            findings.push(
                `${JSON.stringify(name)}: file name is not plain ASCII`,
            )
    }

    let file = null
    let lineNo = 0
    let inHeader = false
    const diff = git([
        'diff',
        '--text',
        '--no-prefix',
        '--unified=0',
        '--no-color',
        '--diff-filter=AMR',
        since,
    ])
    for (const line of diff.split('\n')) {
        // Header lines exist only between "diff --git" and the first hunk; inside a
        // hunk, a removed "-- x" and an added "++ y" print just like them.
        if (line.startsWith('diff --git ')) {
            inHeader = true
            file = null
            continue
        }
        if (inHeader) {
            if (line.startsWith('+++ '))
                file = line === '+++ /dev/null' ? null : line.slice(4)
            if (!line.startsWith('@@')) continue
            inHeader = false
        }
        const hunk = line.match(/^@@ -\S+ \+(\d+)/)
        if (hunk) {
            lineNo = Number(hunk[1])
            continue
        }
        if (!line.startsWith('+')) continue
        const text = line.slice(1)
        if (
            file &&
            !BINARY.test(file) &&
            !MARKDOWN.test(file) &&
            !TRANSLATION.test(file)
        ) {
            const col = text.search(/[^\x00-\x7F]/)
            if (col !== -1) {
                findings.push(
                    `${file}:${lineNo}:${col + 1} non-ASCII ${codepoint(text.slice(col))}`,
                )
            }
        }
        lineNo++
    }
}

if (findings.length) {
    console.error(findings.join('\n'))
    console.error(
        `\n${findings.length} disallowed character(s). Remove them, or write a deliberate one as an escape such as \\u202E.`,
    )
    process.exit(1)
}
console.log('No hidden or look-alike characters.')
