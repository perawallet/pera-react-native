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

import {
    FUNCTION_NODE_TYPES,
    moduleFunctions,
    visitDescendants,
} from '../shared/ast-walk.js'

const REPORTER = 'reportMigrationOutcome'

// Local names the reporter goes by in this file, from `import { x as y }`.
const reporterNames = program => {
    const names = new Set([REPORTER])
    for (const statement of program.body) {
        if (statement.type !== 'ImportDeclaration') continue
        for (const specifier of statement.specifiers) {
            if (specifier.type !== 'ImportSpecifier') continue
            const { imported } = specifier
            const importedName = imported.name ?? imported.value
            if (importedName === REPORTER) names.add(specifier.local.name)
        }
    }
    return names
}

const unwrap = node => {
    let current = node
    while (
        current?.type === 'AwaitExpression' ||
        current?.type === 'ChainExpression'
    ) {
        current =
            current.type === 'AwaitExpression'
                ? current.argument
                : current.expression
    }
    return current
}

const isCallTo = (node, names) => {
    const call = unwrap(node)
    return (
        call?.type === 'CallExpression' &&
        call.callee.type === 'Identifier' &&
        names.has(call.callee.name)
    )
}

// The reporter, plus every module-scope function that calls a reporter
// function anywhere in its body, to a fixpoint.
const reporterFunctionNames = (program, functions) => {
    const names = reporterNames(program)
    let changed = true
    while (changed) {
        changed = false
        for (const [name, fn] of functions) {
            if (names.has(name)) continue
            let calls = false
            visitDescendants(fn.body, node => {
                if (!calls && isCallTo(node, names)) calls = true
            })
            if (calls) {
                names.add(name)
                changed = true
            }
        }
    }
    return names
}

const isReporterStatement = (statement, names) => {
    if (statement.type === 'ExpressionStatement') {
        const { expression } = statement
        return isCallTo(
            expression.type === 'AssignmentExpression'
                ? expression.right
                : expression,
            names,
        )
    }
    return statement.declarations.some(declarator =>
        isCallTo(declarator.init, names),
    )
}

const reportsOnEveryPath = (statement, names) => {
    if (!statement) return false
    if (
        statement.type === 'ExpressionStatement' ||
        statement.type === 'VariableDeclaration'
    ) {
        return isReporterStatement(statement, names)
    }
    if (statement.type === 'BlockStatement') {
        return statement.body.some(child => reportsOnEveryPath(child, names))
    }
    if (statement.type === 'IfStatement') {
        return (
            reportsOnEveryPath(statement.consequent, names) &&
            reportsOnEveryPath(statement.alternate, names)
        )
    }
    if (statement.type === 'TryStatement') {
        return (
            reportsOnEveryPath(statement.finalizer, names) ||
            (reportsOnEveryPath(statement.block, names) &&
                (!statement.handler ||
                    reportsOnEveryPath(statement.handler.body, names)))
        )
    }
    return false
}

const alwaysExits = statement => {
    if (!statement) return false
    if (
        statement.type === 'ReturnStatement' ||
        statement.type === 'ThrowStatement'
    ) {
        return true
    }
    if (statement.type === 'BlockStatement') {
        return alwaysExits(statement.body.at(-1))
    }
    if (statement.type === 'IfStatement') {
        return (
            alwaysExits(statement.consequent) &&
            alwaysExits(statement.alternate)
        )
    }
    if (statement.type === 'TryStatement') {
        return (
            alwaysExits(statement.finalizer) ||
            (alwaysExits(statement.block) &&
                (!statement.handler || alwaysExits(statement.handler.body)))
        )
    }
    return false
}

const statementListOf = parent => {
    if (parent.type === 'BlockStatement') return parent.body
    if (parent.type === 'SwitchCase') return parent.consequent
    return undefined
}

// Walks from the exit up to the runner's body: the exit is covered when an
// earlier sibling statement always reports, or when it leaves through a
// `try` whose `finally` always reports. A throw inside a `try` that has a
// handler is caught, so it is no exit at all.
const classifyExit = (exit, body, names) => {
    if (isCallTo(exit.argument, names)) return 'covered'
    let isCaught = false
    let isCovered = false
    let child = exit
    for (let parent = exit.parent; parent; parent = parent.parent) {
        const list = statementListOf(parent)
        if (list) {
            const earlier = list.slice(0, list.indexOf(child))
            if (
                earlier.some(statement => reportsOnEveryPath(statement, names))
            ) {
                isCovered = true
            }
        }
        if (parent.type === 'TryStatement') {
            if (child === parent.block && parent.handler) isCaught = true
            if (
                (child === parent.block || child === parent.handler) &&
                reportsOnEveryPath(parent.finalizer, names)
            ) {
                isCovered = true
            }
        }
        if (parent === body) break
        child = parent
    }
    if (isCaught && exit.type === 'ThrowStatement') return 'caught'
    return isCovered ? 'covered' : 'unreported'
}

const exitsOf = body => {
    const exits = []
    visitDescendants(body, node => {
        if (FUNCTION_NODE_TYPES.has(node.type)) return false
        if (node.type === 'ReturnStatement' || node.type === 'ThrowStatement') {
            exits.push(node)
        }
        return undefined
    })
    return exits
}

const unreportedExits = (fn, names) => {
    const { body } = fn
    if (body.type !== 'BlockStatement') {
        return isCallTo(body, names) ? [] : [body]
    }
    const unreported = exitsOf(body).filter(
        exit => classifyExit(exit, body, names) === 'unreported',
    )
    const hasImplicitEnd =
        body.body.length === 0 || !alwaysExits(body.body.at(-1))
    if (
        hasImplicitEnd &&
        !body.body.some(statement => reportsOnEveryPath(statement, names))
    ) {
        unreported.push(body.body.at(-1) ?? body)
    }
    return unreported
}

export const migrationRunnersReport = {
    meta: {
        type: 'problem',
        docs: {
            description:
                "Only a mechanism's runner reports a migration outcome, and it reports on every exit",
        },
        messages: {
            outsideRunner:
                "Only a mechanism's runner calls reportMigrationOutcome: emit from the runner, or register this file's runner in .oxlintrc.json.",
            exitUnreported:
                'This exit of {{runner}} reports no outcome. Report on every exit or, for a no-event case the design doc allows (marker set, no legacy data, maintenance pass with nothing to do), add oxlint-disable-next-line naming it.',
            runnerMissing:
                '{{runner}} is registered as a runner in .oxlintrc.json but no module-scope function has that name.',
        },
        schema: [
            {
                type: 'object',
                properties: {
                    runners: { type: 'array', items: { type: 'string' } },
                },
                additionalProperties: false,
            },
        ],
    },
    create(context) {
        const runners = context.options[0]?.runners ?? []

        return {
            Program(program) {
                const baseNames = reporterNames(program)
                if (runners.length === 0) {
                    visitDescendants(program, node => {
                        if (
                            node.type === 'CallExpression' &&
                            isCallTo(node, baseNames)
                        ) {
                            context.report({ node, messageId: 'outsideRunner' })
                        }
                    })
                    return
                }

                const functions = moduleFunctions(program)
                const names = reporterFunctionNames(program, functions)
                for (const runner of runners) {
                    const fn = functions.get(runner)
                    if (!fn) {
                        context.report({
                            node: program,
                            messageId: 'runnerMissing',
                            data: { runner },
                        })
                        continue
                    }
                    for (const node of unreportedExits(fn, names)) {
                        context.report({
                            node,
                            messageId: 'exitUnreported',
                            data: { runner },
                        })
                    }
                }
            },
        }
    },
}
