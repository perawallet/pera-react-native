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

const ALLOW_SWALLOW_MARKER = 'allow-swallow:'

/**
 * Repo-relative entries of the lint scope in docs/MIGRATIONS.md (TypeScript
 * rows); a directory ends in `/`. The `migrate` option of a `guardedPersist`
 * call is checked wherever it sits, so it has no entry here.
 */
export const MIGRATION_LINT_PATHS = [
    'packages/database/src/migrations/',
    'packages/database/src/migrator.ts',
    'packages/migrate/src/',
    'packages/chain-algorand/src/backup/migrate/',
    'extensions/platform-react-native/src/services/migration.ts',
    'extensions/provider/src/keystore/migrations/',
    'extensions/provider/src/keystore/withPeraKeystorePreflight.ts',
    'extensions/provider/src/keystore/withPeraKeystoreRepairs.ts',
    'extensions/provider/src/keystore/repairQuantumMaterial.ts',
    'extensions/provider/src/keystore/passkeyCredentials/',
    'extensions/provider/src/keystore/resealLegacyMaterial.web.ts',
    'packages/shared/src/utils/guarded-persist-core.ts',
]

/**
 * Shipped keystore steps this rule would flag. A locked file never changes, so
 * it cannot take a marker; a new step is not listed and is checked.
 */
export const MIGRATION_LINT_LOCKED_FILES = [
    'extensions/provider/src/keystore/migrations/preflight/0001-retire-hd-root-shadow.ts',
    'extensions/provider/src/keystore/migrations/preflight/0002-lift-nested-material.ts',
    'extensions/provider/src/keystore/migrations/preflight/0004-adopt-material-less-records.ts',
    'extensions/provider/src/keystore/migrations/repairs/0001-normalize-canary13-records.ts',
    'extensions/provider/src/keystore/migrations/repairs/0002-rematerialize-passkey-credentials.ts',
    'extensions/provider/src/keystore/migrations/repairs/0003-mint-passkey-main-key.ts',
    'extensions/provider/src/keystore/migrations/repairs/0004-stamp-quantum-derivation.ts',
    'extensions/provider/src/keystore/migrations/repairs/0005-url-safe-passkey-user-id.ts',
    'extensions/provider/src/keystore/migrations/repairs/0006-readopt-stranded-hd-records.ts',
    'extensions/provider/src/keystore/migrations/repairs/0007-relink-hd-entropy-by-derivation.ts',
    'extensions/provider/src/keystore/migrations/repairs/0008-rerun-early-repairs.ts',
    'extensions/provider/src/keystore/migrations/repairs/0009-readopt-stranded-records.ts',
]

const normalize = filename => filename.replace(/\\/g, '/')

const atEntry = (filename, entry) =>
    entry.endsWith('/')
        ? `/${filename}`.includes(`/${entry}`)
        : `/${filename}`.endsWith(`/${entry}`)

export const isMigrationSource = filename => {
    const file = normalize(filename)
    // String tests, not regexes: the regex forms backtrack on crafted paths.
    const base = file.slice(file.lastIndexOf('/') + 1)
    if (/\/(__tests__|__fixtures__)\//.test(file)) return false
    if (base.includes('.spec.') || base.includes('.test.')) return false
    if (base.includes('Fixture')) return false
    if (MIGRATION_LINT_LOCKED_FILES.some(entry => atEntry(file, entry))) {
        return false
    }
    return (
        /\.(?:v\d+\.)?migration\.ts$/.test(file) ||
        MIGRATION_LINT_PATHS.some(entry => atEntry(file, entry))
    )
}

const FAILURE_OUTCOMES = ['deferred', 'failed', 'refused']
const READ_CALLEE = [/^(read|load)([A-Z]\w*)?$/, /^get[A-Z]\w*$/]
const FUNCTION_TYPES = [
    'FunctionDeclaration',
    'FunctionExpression',
    'ArrowFunctionExpression',
]
const SKIPPED_KEYS = ['parent', 'loc', 'range', 'start', 'end']

const isFunction = node => FUNCTION_TYPES.includes(node?.type)

const propertyName = property => {
    if (property?.type === 'Identifier') return property.name
    if (property?.type === 'Literal') return property.value
    return undefined
}

const stringLiteral = node =>
    node?.type === 'Literal' && typeof node.value === 'string'
        ? node.value
        : undefined

const objectValue = (object, name) =>
    object.properties.find(
        property =>
            property.type === 'Property' &&
            !property.computed &&
            propertyName(property.key) === name,
    )?.value

const isFailureObject = node =>
    node?.type === 'ObjectExpression' &&
    (stringLiteral(objectValue(node, 'status')) === 'failed' ||
        FAILURE_OUTCOMES.includes(stringLiteral(objectValue(node, 'outcome'))))

const calleeName = callee => {
    if (callee?.type === 'Identifier') return callee.name
    if (callee?.type === 'MemberExpression' && !callee.computed) {
        return propertyName(callee.property)
    }
    return undefined
}

const isFailureValue = node =>
    isFailureObject(node) ||
    (node?.type === 'CallExpression' &&
        calleeName(node.callee) === 'readFailed')

const takesFailureOutcome = node =>
    node.type === 'CallExpression' &&
    node.arguments.some(
        argument =>
            argument.type === 'ObjectExpression' &&
            FAILURE_OUTCOMES.includes(
                stringLiteral(objectValue(argument, 'outcome')),
            ),
    )

// Not descending into nested functions: a failure handled only in a callback
// that may never run is still a swallow.
const someNode = (node, test) => {
    if (test(node)) return true
    for (const key of Object.keys(node)) {
        if (SKIPPED_KEYS.includes(key)) continue
        const value = node[key]
        const children = Array.isArray(value) ? value : [value]
        for (const child of children) {
            if (
                child &&
                typeof child.type === 'string' &&
                !isFunction(child) &&
                someNode(child, test)
            ) {
                return true
            }
        }
    }
    return false
}

const handlesFailure = node =>
    someNode(
        node,
        inner =>
            inner.type === 'ThrowStatement' ||
            (inner.type === 'ReturnStatement' &&
                isFailureValue(inner.argument)) ||
            takesFailureOutcome(inner),
    )

const handlerHandlesFailure = fn =>
    fn.body.type === 'BlockStatement'
        ? handlesFailure(fn.body)
        : isFailureValue(fn.body) || someNode(fn.body, takesFailureOutcome)

const readResultCall = node => {
    let current = node
    for (;;) {
        if (current.type === 'AwaitExpression') current = current.argument
        else if (
            current.type === 'UnaryExpression' &&
            current.operator === '!'
        ) {
            current = current.argument
        } else if (
            [
                'ParenthesizedExpression',
                'TSAsExpression',
                'TSNonNullExpression',
                'TSSatisfiesExpression',
                'ChainExpression',
            ].includes(current.type)
        ) {
            current = current.expression
        } else break
    }
    if (current.type === 'LogicalExpression') {
        // `a() ?? b() ?? []` nests as `(a() ?? b()) ?? []`
        return (
            (current.operator === '??' || current.operator === '||') &&
            (readResultCall(current.left) || readResultCall(current.right))
        )
    }
    if (current.type !== 'CallExpression') return false
    const name = calleeName(current.callee)
    return typeof name === 'string' && READ_CALLEE.some(re => re.test(name))
}

const isEmptyDefault = node =>
    (node.type === 'ArrayExpression' && node.elements.length === 0) ||
    (node.type === 'ObjectExpression' && node.properties.length === 0) ||
    (node.type === 'Literal' && node.value === null && node.raw === 'null')

const MARKER = new RegExp(`^\\s*${ALLOW_SWALLOW_MARKER}(.*)$`, 's')

export const noSwallowedMigrationErrors = {
    meta: {
        type: 'problem',
        docs: {
            description:
                'Migration code never turns a failed read into nothing there',
        },
        messages: {
            swallowedCatch:
                'This catch drops the failure, so a failed read can pass for nothing there. Rethrow, `return readFailed(reason)`, report a failure outcome, or add `// allow-swallow: <why>` on this line for a read that is genuinely optional.',
            readDefault:
                'Defaulting a read to empty reports a failed read as nothing there. Keep the `ReadResult`, or add `// allow-swallow: <why>` on this line for a read that is genuinely optional.',
            missingReason:
                '`// allow-swallow:` needs a reason after the colon, saying why this failure may be dropped.',
        },
        schema: [],
    },
    create(context) {
        const { sourceCode } = context
        const wholeFile = isMigrationSource(context.filename)
        if (!wholeFile && !sourceCode.text.includes('guardedPersist')) return {}

        const findings = []
        const migrateFunctions = new Set()
        const migrateNames = new Set()
        const namedFunctions = new Map()

        const addFinding = (node, messageId, line, block) => {
            findings.push({ node, messageId, line, block })
        }

        const checkHandler = (node, fn, line) => {
            if (handlerHandlesFailure(fn)) return
            addFinding(
                node,
                'swallowedCatch',
                line,
                fn.body.type === 'BlockStatement' ? fn.body : undefined,
            )
        }

        const collectMigrate = value => {
            if (isFunction(value)) {
                migrateFunctions.add(value)
                if (
                    value.type === 'ArrowFunctionExpression' &&
                    value.body.type === 'CallExpression' &&
                    value.body.callee.type === 'Identifier'
                ) {
                    migrateNames.add(value.body.callee.name)
                }
            } else if (value?.type === 'Identifier') {
                migrateNames.add(value.name)
            }
        }

        const declareFunction = (name, fn, declaration) => {
            const parent = declaration.parent
            const top =
                parent?.type === 'Program' || parent?.parent?.type === 'Program'
            if (top && isFunction(fn)) namedFunctions.set(name, fn)
        }

        return {
            CatchClause(node) {
                checkHandler(node, { body: node.body }, node.loc.start.line)
            },
            CallExpression(node) {
                const { callee } = node
                if (
                    callee.type === 'MemberExpression' &&
                    !callee.computed &&
                    propertyName(callee.property) === 'catch' &&
                    isFunction(node.arguments[0])
                ) {
                    checkHandler(
                        callee.property,
                        node.arguments[0],
                        callee.property.loc.start.line,
                    )
                }
                if (
                    callee.type === 'Identifier' &&
                    callee.name === 'guardedPersist'
                ) {
                    for (const argument of node.arguments) {
                        if (argument.type === 'ObjectExpression') {
                            collectMigrate(objectValue(argument, 'migrate'))
                        }
                    }
                }
            },
            FunctionDeclaration(node) {
                if (node.id) declareFunction(node.id.name, node, node)
            },
            VariableDeclarator(node) {
                if (node.id.type === 'Identifier' && node.init) {
                    declareFunction(node.id.name, node.init, node.parent)
                }
            },
            LogicalExpression(node) {
                if (
                    (node.operator === '??' || node.operator === '||') &&
                    isEmptyDefault(node.right) &&
                    readResultCall(node.left)
                ) {
                    addFinding(node, 'readDefault', node.loc.start.line)
                }
            },
            'Program:exit'() {
                for (const name of migrateNames) {
                    const fn = namedFunctions.get(name)
                    if (fn) migrateFunctions.add(fn)
                }
                const markers = sourceCode
                    .getAllComments()
                    .filter(comment => comment.type === 'Line')
                    .map(comment => ({
                        line: comment.loc.start.line,
                        start: comment.range[0],
                        match: MARKER.exec(comment.value),
                    }))
                    .filter(marker => marker.match !== null)

                const inScope = node => {
                    if (wholeFile) return true
                    for (let up = node; up; up = up.parent) {
                        if (migrateFunctions.has(up)) return true
                    }
                    return false
                }

                // oxfmt moves a comment written after `catch {` to the first line
                // inside the block, so that position counts as the catch line.
                const markerFor = ({ line, block }) =>
                    markers.find(marker => {
                        if (marker.line === line) return true
                        if (block === undefined) return false
                        const first = block.body[0]
                        return (
                            marker.start > block.range[0] &&
                            marker.start <
                                (first ? first.range[0] : block.range[1])
                        )
                    })

                for (const finding of findings) {
                    if (!inScope(finding.node)) continue
                    const marker = markerFor(finding)
                    if (marker === undefined) {
                        context.report({
                            node: finding.node,
                            messageId: finding.messageId,
                        })
                    } else if (!/\p{L}/u.test(marker.match[1])) {
                        context.report({
                            node: finding.node,
                            messageId: 'missingReason',
                        })
                    }
                }
            },
        }
    },
}
