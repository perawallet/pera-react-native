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
    isExcludedMigrationPath,
    isInGuardedPersistMigrate,
    isMigrationSourcePath,
} from '../shared/migration-scope.js'
import { mentionsTypeReference } from './type-reference.js'

const WIPE_METHODS = [
    'wipeLegacyData',
    'wipeOrphanedLegacySecrets',
    'wipeMigratedLegacyData',
]
const DISCARD_METHODS = ['resetLegacyData']
// `destroyMasterKey` and MMKV's `clearAll` take every sealed record with them.
const KEYSTORE_DELETE_CALLS = [
    'clearAll',
    'clearKeystore',
    'deleteKey',
    'destroyMasterKey',
    'removeSecret',
]
const KEYSTORE_HANDLES = ['keystore', 'secrets']
const KEYSTORE_HANDLE_METHODS = ['remove', 'clear']
const KEY_VALUE_DELETE_METHODS = ['remove', 'removeItem', 'delete']
const KEYSTORE_KEY_PREFIXES = ['k/', 'm/']
const KEYSTORE_PREFIX_CONSTANTS = ['METADATA_PREFIX', 'MATERIAL_PREFIX']
// Their revisions get a supervised `storage`: the runner holds every delete of
// a secret copy until the gate drains it.
const SUPERVISED_REVISION_DIRS = [
    'extensions/provider/src/keystore/migrations/preflight/',
    'extensions/provider/src/keystore/migrations/repairs/',
]

const REVISION_FILE = /^\d{4}-.+\.ts$/
const AUTHORIZATION = 'DeleteAuthorization'
const REVISION_CONTEXT = 'PeraMigrationContext'
const GATE = 'deleteVerified'
const FUNCTIONS = new Set([
    'ArrowFunctionExpression',
    'FunctionExpression',
    'FunctionDeclaration',
])
const ITERATION_METHODS = new Set([
    'map',
    'flatMap',
    'forEach',
    'filter',
    'some',
    'every',
])
const MAP_TYPES = new Set(['Map', 'Set', 'ReadonlyMap', 'ReadonlySet'])

const asPath = filename => `/${filename.replace(/\\/g, '/')}`

const isSupervisedRevision = filename => {
    const path = asPath(filename)
    return (
        REVISION_FILE.test(path.slice(path.lastIndexOf('/') + 1)) &&
        SUPERVISED_REVISION_DIRS.some(dir => path.includes(`/${dir}`))
    )
}

const calleeName = callee => {
    if (callee.type === 'Identifier') return callee.name
    if (callee.type === 'MemberExpression' && !callee.computed) {
        return callee.property.name
    }
    return undefined
}

const keyName = property =>
    !property.computed && property.key
        ? (property.key.name ?? property.key.value)
        : undefined

const referenceName = typeName =>
    typeName.type === 'Identifier' ? typeName.name : typeName.right?.name

const isAuthorizationType = type => {
    if (type?.type !== 'TSTypeReference') return false
    const name = referenceName(type.typeName)
    if (name === AUTHORIZATION) return true
    const args = type.typeArguments ?? type.typeParameters
    return (
        name === 'Readonly' &&
        args?.params.length === 1 &&
        isAuthorizationType(args.params[0])
    )
}

// An optional, defaulted or union-typed parameter can be absent, and a helper
// shaped that way would run its delete with no token.
const hasAuthorizationParameter = fn => {
    const [first] = fn.params
    return (
        first?.type === 'Identifier' &&
        first.optional !== true &&
        isAuthorizationType(first.typeAnnotation?.typeAnnotation)
    )
}

const objectArgumentCall = fn => {
    const property = fn.parent
    if (property?.type !== 'Property' || property.value !== fn) return null
    const options = property.parent
    const call = options?.parent
    if (
        options?.type !== 'ObjectExpression' ||
        call?.type !== 'CallExpression' ||
        !call.arguments.includes(options)
    ) {
        return null
    }
    return { property, call }
}

// A local function named like the gate would mint its own token, so the callee
// must be the imported `deleteVerified`, not a binding declared in this file.
const isGateCallee = (callee, sourceCode) => {
    if (callee.type !== 'Identifier' || callee.name !== GATE) return false
    let scope = sourceCode.getScope(callee)
    while (scope) {
        const variable = scope.set.get(GATE)
        if (variable) {
            return variable.defs.every(def => def.type === 'ImportBinding')
        }
        scope = scope.upper
    }
    return true
}

const isGateRemoveCallback = (fn, sourceCode) => {
    const found = objectArgumentCall(fn)
    return (
        found !== null &&
        keyName(found.property) === 'remove' &&
        isGateCallee(found.call.callee, sourceCode)
    )
}

const enclosingFunctions = node => {
    const functions = []
    for (let up = node.parent; up; up = up.parent) {
        if (FUNCTIONS.has(up.type)) functions.push(up)
    }
    return functions
}

const isAuthorizedFunction = (fn, sourceCode) =>
    hasAuthorizationParameter(fn) || isGateRemoveCallback(fn, sourceCode)

const isAuthorized = (node, sourceCode) =>
    enclosingFunctions(node).some(fn => isAuthorizedFunction(fn, sourceCode))

const isIterationCallback = fn => {
    const call = fn.parent
    return (
        call?.type === 'CallExpression' &&
        call.arguments.includes(fn) &&
        call.callee.type === 'MemberExpression' &&
        !call.callee.computed &&
        ITERATION_METHODS.has(call.callee.property.name)
    )
}

// The token must be the first parameter of the function that owns it, reached
// only through synchronous array callbacks. A closure made in `remove` and run
// after the gate returns would otherwise carry the token past the gate. Any
// other call's `remove` callback can be handed any value, so it forwards a
// token only when its parameter is annotated `DeleteAuthorization`, which only
// the gate can mint.
const forwardsOwnAuthorization = (node, sourceCode) => {
    const [argument] = node.arguments
    const token =
        argument?.type === 'MemberExpression' &&
        !argument.computed &&
        argument.property.name === 'proved'
            ? argument.object
            : argument
    if (token?.type !== 'Identifier') return false
    const def = findDefinition(token, sourceCode)
    if (def?.type !== 'Parameter') return false
    const owner = def.node
    for (const fn of enclosingFunctions(node)) {
        if (fn === owner) {
            return (
                fn.params[0] === def.name &&
                isAuthorizedFunction(fn, sourceCode)
            )
        }
        if (!isIterationCallback(fn)) return false
    }
    return false
}

const functionName = fn => {
    if (fn.type === 'FunctionDeclaration') return fn.id?.name
    const { parent } = fn
    if (
        parent?.type === 'MethodDefinition' ||
        parent?.type === 'PropertyDefinition' ||
        parent?.type === 'Property'
    ) {
        return keyName(parent)
    }
    if (
        parent?.type === 'VariableDeclarator' &&
        parent.id.type === 'Identifier'
    ) {
        return parent.id.name
    }
    return undefined
}

const findDefinition = (identifier, sourceCode) => {
    let scope = sourceCode.getScope(identifier)
    while (scope) {
        const variable = scope.set.get(identifier.name)
        if (variable)
            return variable.defs.length === 1 ? variable.defs[0] : null
        scope = scope.upper
    }
    return null
}

const constInit = (identifier, sourceCode) => {
    const def = findDefinition(identifier, sourceCode)
    const isConst =
        def?.type === 'Variable' &&
        def.parent?.kind === 'const' &&
        def.node.id.type === 'Identifier'
    return isConst ? (def.node.init ?? null) : null
}

const isMapOrSet = (receiver, sourceCode) => {
    if (receiver.type !== 'Identifier') return false
    const def = findDefinition(receiver, sourceCode)
    if (def === null) return false
    if (def.type === 'Variable') {
        const { init, id } = def.node
        if (
            init?.type === 'NewExpression' &&
            init.callee.type === 'Identifier' &&
            MAP_TYPES.has(init.callee.name)
        ) {
            return true
        }
        return [...MAP_TYPES].some(name =>
            mentionsTypeReference(id.typeAnnotation, name),
        )
    }
    return (
        def.type === 'Parameter' &&
        [...MAP_TYPES].some(name =>
            mentionsTypeReference(def.name.typeAnnotation, name),
        )
    )
}

const isPrefixOperand = node => {
    if (node.type === 'Literal' && typeof node.value === 'string') {
        return KEYSTORE_KEY_PREFIXES.some(prefix =>
            node.value.startsWith(prefix),
        )
    }
    if (node.type === 'Identifier') {
        return KEYSTORE_PREFIX_CONSTANTS.includes(node.name)
    }
    if (node.type === 'TemplateLiteral') {
        const head = node.quasis[0]?.value.cooked ?? ''
        if (head === '') {
            const [first] = node.expressions
            return first !== undefined && isPrefixOperand(first)
        }
        return KEYSTORE_KEY_PREFIXES.some(prefix => head.startsWith(prefix))
    }
    return false
}

const isKeystoreKey = (node, sourceCode) => {
    let leftmost = node
    while (leftmost.type === 'BinaryExpression' && leftmost.operator === '+') {
        leftmost = leftmost.left
    }
    if (isPrefixOperand(leftmost)) return true
    if (leftmost.type !== 'Identifier') return false
    const init = constInit(leftmost, sourceCode)
    if (init === null) return false
    let start = init
    while (start.type === 'BinaryExpression' && start.operator === '+') {
        start = start.left
    }
    return isPrefixOperand(start)
}

const isKeystoreHandle = receiver => {
    if (receiver.type === 'Identifier') {
        return KEYSTORE_HANDLES.includes(receiver.name)
    }
    return (
        receiver.type === 'MemberExpression' &&
        !receiver.computed &&
        KEYSTORE_HANDLES.includes(receiver.property.name)
    )
}

const annotatedAsRevisionContext = typeAnnotation =>
    mentionsTypeReference(typeAnnotation, REVISION_CONTEXT)

const isRevisionContextParameter = (identifier, sourceCode) => {
    const def = findDefinition(identifier, sourceCode)
    if (def?.type !== 'Parameter') return false
    for (const parameter of def.node.params) {
        const target =
            parameter.type === 'AssignmentPattern' ? parameter.left : parameter
        if (target === def.name) {
            return annotatedAsRevisionContext(target.typeAnnotation)
        }
        if (
            target.type === 'ObjectPattern' &&
            target.properties.some(
                property =>
                    property.type === 'Property' && property.value === def.name,
            )
        ) {
            return annotatedAsRevisionContext(target.typeAnnotation)
        }
    }
    return false
}

const isRevisionContextStorage = (receiver, sourceCode) => {
    if (receiver.type === 'MemberExpression') {
        return (
            !receiver.computed &&
            receiver.property.name === 'storage' &&
            receiver.object.type === 'Identifier' &&
            isRevisionContextParameter(receiver.object, sourceCode)
        )
    }
    if (receiver.type !== 'Identifier') return false
    if (isRevisionContextParameter(receiver, sourceCode)) return true
    const def = findDefinition(receiver, sourceCode)
    if (def?.type !== 'Variable' || def.node.id.type !== 'ObjectPattern') {
        return false
    }
    const { init } = def.node
    return (
        init?.type === 'Identifier' &&
        def.node.id.properties.some(
            property =>
                property.type === 'Property' && property.value === def.name,
        ) &&
        isRevisionContextParameter(init, sourceCode)
    )
}

export const noDirectSecretDelete = {
    meta: {
        type: 'problem',
        docs: {
            description:
                'Delete secret material in migration code only behind the verified-delete gate',
        },
        messages: {
            wipe: "A platform wipe needs the gate's proof: call {{method}} with the first parameter of the `remove` callback of the imported `deleteVerified`, or of a function whose first parameter is annotated `DeleteAuthorization`.",
            discard:
                '{{method}} discards every secret the owner has. Run it inside the `remove` callback of `deleteVerified`, or in a function whose first parameter is a `DeleteAuthorization`.',
            keystoreDelete:
                '{{method}} deletes keystore secrets without the gate: run it inside the `remove` callback of `deleteVerified`, or in a function whose first parameter is a `DeleteAuthorization`.',
            keystoreKeyDelete:
                "This deletes a keystore record (`k/`, `m/`) without the gate: run it inside the `remove` callback of `deleteVerified`, in a function whose first parameter is a `DeleteAuthorization`, or through a keystore revision's context `storage`, with the parameter annotated `PeraMigrationContext`.",
            escape: 'Use the authorization only by passing it to a call or reading `.proved`: storing, returning or capturing it lets it be replayed after the gate returns.',
            cast: 'Only the verified-delete gate mints a `DeleteAuthorization`: take the authorization `deleteVerified` passes to `remove`, never cast to one.',
        },
        schema: [],
    },
    create(context) {
        const { filename, sourceCode } = context
        const isSourceFile = isMigrationSourcePath(filename)
        const mayHoldStoreMigration =
            !isExcludedMigrationPath(filename) &&
            sourceCode.text.includes('guardedPersist')
        if (!isSourceFile && !mayHoldStoreMigration) return {}

        const isInScope = node =>
            isSourceFile || isInGuardedPersistMigrate(node)

        const reportCast = node => {
            if (
                isInScope(node) &&
                mentionsTypeReference(node.typeAnnotation, AUTHORIZATION)
            ) {
                context.report({ node, messageId: 'cast' })
            }
        }

        // Handing the token to a call or reading `.proved` is the only use: a
        // stored, returned or captured token could be replayed after the gate.
        const reportEscapes = fn => {
            const [first] = fn.params
            if (
                first?.type !== 'Identifier' ||
                !isAuthorizedFunction(fn, sourceCode) ||
                !isInScope(fn)
            ) {
                return
            }
            const variable = sourceCode.getScope(fn).set.get(first.name)
            for (const { identifier } of variable?.references ?? []) {
                const { parent } = identifier
                const isCallArgument =
                    parent?.type === 'CallExpression' &&
                    parent.arguments.includes(identifier)
                const isProved =
                    parent?.type === 'MemberExpression' &&
                    parent.object === identifier &&
                    !parent.computed &&
                    parent.property.name === 'proved'
                if (!isCallArgument && !isProved) {
                    context.report({ node: identifier, messageId: 'escape' })
                }
            }
        }

        return {
            ArrowFunctionExpression: reportEscapes,
            FunctionExpression: reportEscapes,
            FunctionDeclaration: reportEscapes,
            TSAsExpression: reportCast,
            TSTypeAssertion: reportCast,
            CallExpression(node) {
                if (!isInScope(node)) return
                const { callee } = node
                const name = calleeName(callee)
                if (name === undefined) return
                const isMember = callee.type === 'MemberExpression'
                const report = (messageId, method = name) =>
                    context.report({ node, messageId, data: { method } })

                // The exported `wipeMigratedLegacyData` orchestrator runs the gate itself; only the native module's method of that name is a wipe.
                const isWipe =
                    WIPE_METHODS.includes(name) &&
                    (isMember || name !== 'wipeMigratedLegacyData')
                if (isWipe) {
                    if (!forwardsOwnAuthorization(node, sourceCode)) report('wipe')
                    return
                }
                if (DISCARD_METHODS.includes(name)) {
                    const [innermost] = enclosingFunctions(node)
                    const isOwnBinding =
                        innermost !== undefined &&
                        functionName(innermost) === name
                    if (!isOwnBinding && !isAuthorized(node, sourceCode)) report('discard')
                    return
                }
                if (KEYSTORE_DELETE_CALLS.includes(name)) {
                    if (!isAuthorized(node, sourceCode)) report('keystoreDelete')
                    return
                }
                if (!isMember) return
                const receiver = callee.object
                if (
                    KEYSTORE_HANDLE_METHODS.includes(name) &&
                    isKeystoreHandle(receiver)
                ) {
                    if (
                        !isMapOrSet(receiver, sourceCode) &&
                        !isAuthorized(node, sourceCode)
                    ) {
                        report('keystoreDelete', `${name}()`)
                    }
                    return
                }
                const [key] = node.arguments
                if (
                    KEY_VALUE_DELETE_METHODS.includes(name) &&
                    key !== undefined &&
                    isKeystoreKey(key, sourceCode) &&
                    !isMapOrSet(receiver, sourceCode) &&
                    !isAuthorized(node, sourceCode) &&
                    !(
                        isSupervisedRevision(filename) &&
                        isRevisionContextStorage(receiver, sourceCode)
                    )
                ) {
                    report('keystoreKeyDelete')
                }
            },
        }
    },
}
