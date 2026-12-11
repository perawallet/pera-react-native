/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { create } from 'zustand'
import { guardedPersist } from '@perawallet/wallet-core-shared'

export const useMislabelledStore = create<{ n: number }>()(
    guardedPersist(() => ({ n: 0 }), {
        name: 'mislabelled-store',
        version: 1,
    }),
)
