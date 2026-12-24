/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'

declare const useSelectedScope: (chainId: string) => object

export const scope = useSelectedScope(ALGORAND_CHAIN_ID)
export const evmScope = useSelectedScope(ETHEREUM_CHAIN_ID)
export const baseScope = useSelectedScope(BASE_CHAIN_ID)
export const algorandScope = useSelectedScope('algorand')
export const ethereumScope = useSelectedScope('ethereum')
export const account = { family: 'evm' }
export const typed: ChainId = 'polygon'
