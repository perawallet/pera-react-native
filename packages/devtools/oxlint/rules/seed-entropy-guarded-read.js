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


const READ = 'withSecret'
const ENTROPY_ID = 'entropyChildIdOf'

const calleeName = callee => {
    if (callee.type === 'Identifier') return callee.name
    if (callee.type === 'MemberExpression' && !callee.computed) {
        return callee.property.name
    }
    return undefined
}

// `id!`, `id as string` and `id ?? ''` all still name the entropy record.
const unwrap = node => {
    let inner = node
    while (
        inner?.type === 'TSNonNullExpression' ||
        inner?.type === 'TSAsExpression' ||
        inner?.type === 'LogicalExpression'
    ) {
        inner = inner.type === 'LogicalExpression' ? inner.left : inner.expression
    }
    return inner
}

const isEntropyIdCall = node =>
    node?.type === 'CallExpression' && calleeName(node.callee) === ENTROPY_ID

const initOf = (identifier, sourceCode) => {
    let scope = sourceCode.getScope(identifier)
    while (scope) {
        const variable = scope.set.get(identifier.name)
        if (variable) {
            const [def] = variable.defs
            return def?.type === 'Variable' ? unwrap(def.node.init) : undefined
        }
        scope = scope.upper
    }
    return undefined
}

/**
 * Catches the direct misuse before review. An id handed through a parameter
 * gets past it, which is why `withSecret` also refuses the record at runtime.
 */
export const seedEntropyGuardedRead = {
    meta: {
        type: 'problem',
        docs: {
            description:
                'Read the entropy of a seed only through kmsCore.withSeedEntropy',
        },
        messages: {
            unguarded:
                'withSecret does not check who may read this seed. Use kmsCore.withSeedEntropy(seedKeyId, domain, handler), which does.',
        },
        schema: [],
    },
    create(context) {
        const { sourceCode } = context
        return {
            CallExpression(node) {
                if (calleeName(node.callee) !== READ) return
                const secretId = unwrap(node.arguments[0])
                const isEntropyId =
                    isEntropyIdCall(secretId) ||
                    (secretId?.type === 'Identifier' &&
                        isEntropyIdCall(initOf(secretId, sourceCode)))
                if (isEntropyId) {
                    context.report({ node, messageId: 'unguarded' })
                }
            },
        }
    },
}
