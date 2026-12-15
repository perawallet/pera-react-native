/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { create } from 'zustand'
import { guardedPersist } from '@perawallet/wallet-core-shared'

const migrate = (state: unknown) => state as { n: number }

export const useGapStore = create<{ n: number }>()(
    guardedPersist(() => ({ n: 0 }), {
        name: 'gap-store',
        version: 3,
        migrate,
    }),
)
