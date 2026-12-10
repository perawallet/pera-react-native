/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { create } from 'zustand'
import { guardedPersist } from '@perawallet/wallet-core-shared'

export const useCacheStore = create<{ n: number }>()(
    guardedPersist(() => ({ n: 0 }), {
        name: 'cache-store',
        version: 3,
        isCache: true,
    }),
)
