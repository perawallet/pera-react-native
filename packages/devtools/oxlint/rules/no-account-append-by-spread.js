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

const isAppendingArray = node =>
    node?.type === 'ArrayExpression' &&
    node.elements.length > 1 &&
    node.elements.some(element => element?.type === 'SpreadElement')

// A React state updater takes a function, so it passes on its own.
const isSetAccounts = callee => {
    if (callee.type === 'Identifier') return callee.name === 'setAccounts'
    return (
        callee.type === 'MemberExpression' &&
        !callee.computed &&
        callee.property.name === 'setAccounts'
    )
}

export const noAccountAppendBySpread = {
    meta: {
        type: 'problem',
        docs: {
            description:
                'Add accounts with addAccounts, never by writing back a spread of the list',
        },
        messages: {
            appendBySpread:
                'This writes back a list read earlier, dropping any account added since. Pass only the new accounts to addAccounts, which reads the list at the write.',
        },
        schema: [],
    },
    create(context) {
        const report = node =>
            context.report({ node, messageId: 'appendBySpread' })
        return {
            CallExpression(node) {
                const [list] = node.arguments
                if (isSetAccounts(node.callee) && isAppendingArray(list)) {
                    report(list)
                }
            },
            VariableDeclaration(node) {
                if (node.kind !== 'const') return
                for (const declarator of node.declarations) {
                    if (!isAppendingArray(declarator.init)) continue
                    const variables =
                        context.sourceCode.getDeclaredVariables(declarator)
                    for (const variable of variables) {
                        for (const { identifier } of variable.references) {
                            const { parent } = identifier
                            if (
                                parent?.type === 'CallExpression' &&
                                parent.arguments[0] === identifier &&
                                isSetAccounts(parent.callee)
                            ) {
                                report(identifier)
                            }
                        }
                    }
                }
            },
        }
    },
}
