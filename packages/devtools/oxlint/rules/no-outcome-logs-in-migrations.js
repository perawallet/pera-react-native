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

import { moduleFunctions, visitDescendants } from '../shared/ast-walk.js'

const OUTCOME_METHODS = new Set(['info', 'warn'])

const outcomeMethodOf = node => {
    const { callee } = node
    if (
        callee.type === 'MemberExpression' &&
        !callee.computed &&
        callee.object.type === 'Identifier' &&
        callee.object.name === 'logger' &&
        callee.property.type === 'Identifier' &&
        OUTCOME_METHODS.has(callee.property.name)
    ) {
        return callee.property.name
    }
    return undefined
}

const isMigrateKey = property =>
    property.type === 'Property' &&
    ((!property.computed &&
        property.key.type === 'Identifier' &&
        property.key.name === 'migrate') ||
        (property.key.type === 'Literal' && property.key.value === 'migrate'))

// The `migrate` of every object argument to `guardedPersist(...)`: inline, or
// an identifier naming a module-scope function of the same file.
const storeMigrateFunctions = program => {
    const functions = moduleFunctions(program)
    const migrates = new Set()
    visitDescendants(program, node => {
        if (
            node.type !== 'CallExpression' ||
            node.callee.type !== 'Identifier' ||
            node.callee.name !== 'guardedPersist'
        ) {
            return
        }
        for (const argument of node.arguments) {
            if (argument.type !== 'ObjectExpression') continue
            for (const property of argument.properties) {
                if (!isMigrateKey(property)) continue
                const { value } = property
                const migrate =
                    value.type === 'Identifier'
                        ? functions.get(value.name)
                        : value
                if (migrate) migrates.add(migrate)
            }
        }
    })
    return migrates
}

export const noOutcomeLogsInMigrations = {
    meta: {
        type: 'problem',
        docs: {
            description:
                'Migration outcomes reach telemetry through the runner, never through logger.info or logger.warn',
        },
        messages: {
            outcomeLog:
                "logger.{{method}} in migration code never leaves the device. Report the outcome through the runner's reportMigrationOutcome event (docs/MIGRATIONS.md, invariant 4); keep a diagnostic at logger.debug.",
        },
        schema: [
            {
                type: 'object',
                properties: { scope: { enum: ['file', 'store-migrate'] } },
                additionalProperties: false,
            },
        ],
    },
    create(context) {
        const scope = context.options[0]?.scope ?? 'file'
        const reportCall = node => {
            const method = outcomeMethodOf(node)
            if (method) {
                context.report({
                    node,
                    messageId: 'outcomeLog',
                    data: { method },
                })
            }
        }

        if (scope === 'file') return { CallExpression: reportCall }

        return {
            Program(program) {
                for (const migrate of storeMigrateFunctions(program)) {
                    visitDescendants(migrate, node => {
                        if (node.type === 'CallExpression') reportCall(node)
                    })
                }
            },
        }
    },
}
