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

export const FUNCTION_NODE_TYPES = new Set([
    'FunctionDeclaration',
    'FunctionExpression',
    'ArrowFunctionExpression',
])

const SKIPPED_KEYS = new Set(['parent', 'loc', 'range'])

const isNode = value =>
    value !== null &&
    typeof value === 'object' &&
    typeof value.type === 'string'

// Depth-first over every descendant; returning false from `visit` skips that
// child's own descendants.
export const visitDescendants = (node, visit) => {
    for (const key of Object.keys(node)) {
        if (SKIPPED_KEYS.has(key)) continue
        const value = node[key]
        const children = Array.isArray(value) ? value : [value]
        for (const child of children) {
            if (!isNode(child)) continue
            if (visit(child) !== false) visitDescendants(child, visit)
        }
    }
}

const isFunctionValue = node =>
    node?.type === 'ArrowFunctionExpression' ||
    node?.type === 'FunctionExpression'

// Module-scope `function f` and `const f = <arrow | function expression>`,
// exported or not.
export const moduleFunctions = program => {
    const functions = new Map()
    for (const statement of program.body) {
        const declaration =
            (statement.type === 'ExportNamedDeclaration' ||
                statement.type === 'ExportDefaultDeclaration') &&
            statement.declaration
                ? statement.declaration
                : statement
        if (declaration.type === 'FunctionDeclaration' && declaration.id) {
            functions.set(declaration.id.name, declaration)
        } else if (declaration.type === 'VariableDeclaration') {
            for (const declarator of declaration.declarations) {
                if (
                    declarator.id.type === 'Identifier' &&
                    isFunctionValue(declarator.init)
                ) {
                    functions.set(declarator.id.name, declarator.init)
                }
            }
        }
    }
    return functions
}
