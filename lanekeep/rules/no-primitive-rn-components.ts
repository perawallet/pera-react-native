/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { defineRule } from 'lanekeep'
import { productionSource } from '../shared/scope.js'

const BANNED: Record<string, string> = {
    Text: 'PWText',
    View: 'PWView',
    ScrollView: 'PWScrollView',
    FlatList: 'PWFlatList',
    TouchableOpacity: 'PWTouchableOpacity',
    Image: 'PWImage',
    Switch: 'PWSwitch',
}

export default defineRule({
    id: 'pera/no-primitive-rn-components',
    severity: 'error',
    card: {
        message: 'primitive react-native component imported directly',
        remediation:
            "Import the app's wrapper from '@components/core' (see apps/<app>/src/components/core/index.ts).",
        examples: {
            bad: "import { View } from 'react-native'",
            good: "import { PWView } from '@components/core'",
        },
    },
    gates: productionSource({
        fileContains: ['react-native'],
        // The wrappers themselves must import the primitives they wrap, and
        // the benchmark app is a separate app with no theme to wrap them in.
        pathNotMatches: [
            'apps/mobile/src/components/core/**',
            'apps/whitelabel/src/components/core/**',
            'apps/benchmarks/**',
        ],
    }),
    query: `
        (import_statement
          (import_clause (named_imports (import_specifier) @spec))
          (string (string_fragment) @src)
          (#eq? @src "react-native"))
    `,
    check(ctx, m) {
        const spec = m.spec
        if (spec === undefined) return

        const parts = ctx.children(spec)
        // A type-only import erases at compile time, so it can never stand in for a
        // runtime primitive.
        // `import { type Foo }` — the specifier carries its own `type` child.
        if (parts.some(p => ctx.kind(p) === 'type')) return
        // `import type { Foo }` — the `type` sits on the declaration instead.
        const stmt = ctx.closestAncestor(spec, '(import_statement) @s')?.s
        if (
            stmt !== undefined &&
            ctx.children(stmt).some(p => ctx.kind(p) === 'type')
        ) {
            return
        }

        // For `{ Foo as Bar }` the first identifier is the imported name,
        // which is the one that must be checked against the ban list.
        const imported = parts.find(p => ctx.kind(p) === 'identifier')
        if (imported === undefined) return
        const name = ctx.text(imported)
        if (name === undefined) return

        const pw = BANNED[name]
        if (pw === undefined) return
        ctx.report(
            spec,
            `Use the @components/core wrapper (${pw} in mobile) instead of ${name} from 'react-native'`,
        )
    },
})
