/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { create } from 'zustand'
import { guardedPersist } from '@perawallet/wallet-core-shared'
import { STORE_NAME } from './store-names'

export const useUnresolvedStore = create<{ n: number }>()(
    guardedPersist(() => ({ n: 0 }), {
        name: STORE_NAME,
        version: 1,
    }),
)
