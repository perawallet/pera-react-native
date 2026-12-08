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

import type { Migration } from '@algorandfoundation/provider-migrations'
import type { PeraMigrationContext } from '../types'
import { migration as r0001 } from './0001-normalize-canary13-records'
import { migration as r0002 } from './0002-rematerialize-passkey-credentials'
import { migration as r0003 } from './0003-mint-passkey-main-key'
import { migration as r0004 } from './0004-stamp-quantum-derivation'
import { migration as r0005 } from './0005-url-safe-passkey-user-id'
import { migration as r0006 } from './0006-readopt-stranded-hd-records'
import { migration as r0007 } from './0007-relink-hd-entropy-by-derivation'

/**
 * Permanent ledger key. Renaming it makes the engine believe this module has
 * never migrated and re-run every revision from zero.
 */
export const REPAIRS_MODULE_ID = 'com.perawallet.wallet/keystore-repairs'

/** Every repair revision, ascending by id. */
export const repairsMigrations: readonly Migration<PeraMigrationContext>[] = [
    r0001,
    r0002,
    r0003,
    r0004,
    r0005,
    r0006,
    r0007,
]
