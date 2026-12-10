/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { create } from 'zustand'
import { guardedPersist } from '@perawallet/wallet-core-shared'

export const useNoMigrateStore = create<{ n: number }>()(
    guardedPersist(() => ({ n: 0 }), {
        name: 'no-migrate-store',
        version: 2,
    }),
)
