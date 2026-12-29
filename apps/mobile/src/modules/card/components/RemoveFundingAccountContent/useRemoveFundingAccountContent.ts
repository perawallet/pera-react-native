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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
    FundingType,
    setCardFundingType,
    useCardStore,
} from '@perawallet/wallet-core-card'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type {
    ChainScope,
    NetworkId,
} from '@perawallet/wallet-core-chain-contract'
import { getChainDescriptor } from '@perawallet/wallet-core-chain-shared'
import type { Optional } from '@perawallet/wallet-core-shared'
import { useSingleFlight } from '@hooks/useSingleFlight'
import { useRequirePinVerification } from '@modules/security'
import { useAutoDrawSwitch, useCardErrorToast, useCardScope } from '../../hooks'
import { cardAccountAddressOf } from '../../utils/cardAccountAddress'

export type UseRemoveFundingAccountContentParams = {
    account: WalletAccount
    /** Networks to stop it on. */
    scopes: ChainScope[]
    onContinue: () => void
}

export type UseRemoveFundingAccountContentResult = {
    isStopping: boolean
    /** Set when only a network that isn't selected is left: signing works on the selected one alone. */
    networkToSwitchTo: Optional<string>
    handleStopAndContinue: () => Promise<void>
}

export const useRemoveFundingAccountContent = ({
    account,
    scopes,
    onContinue,
}: UseRemoveFundingAccountContentParams): UseRemoveFundingAccountContentResult => {
    const { chainId, networkId } = useCardScope()
    const { requirePinVerification } = useRequirePinVerification()
    const { disableAutoDraw } = useAutoDrawSwitch()
    const connectedAddress = useCardStore(
        state => state.connectedFundingSourceAddress,
    )
    const showError = useCardErrorToast()
    const { isPending: isStopping, run } = useSingleFlight()

    const [stoppedNetworks, setStoppedNetworks] = useState<NetworkId[]>([])
    const { isOnSelected, otherNetwork } = useMemo(() => {
        const left = scopes
            .map(scope => scope.networkId)
            .filter(id => !stoppedNetworks.includes(id))
        return {
            isOnSelected: left.includes(networkId),
            otherNetwork: left.find(id => id !== networkId),
        }
    }, [scopes, stoppedNetworks, networkId])

    const isMountedRef = useRef(true)
    useEffect(() => {
        isMountedRef.current = true
        return () => {
            isMountedRef.current = false
        }
    }, [])

    const stop = useCallback(async (): Promise<boolean> => {
        if (!(await requirePinVerification())) return false
        try {
            await disableAutoDraw(account)
        } catch (error) {
            await showError(error)
            return false
        }
        if (connectedAddress === cardAccountAddressOf(account, chainId)) {
            setCardFundingType(FundingType.Manual)
        }
        return true
    }, [
        account,
        chainId,
        connectedAddress,
        requirePinVerification,
        disableAutoDraw,
        showError,
    ])

    const handleStopAndContinue = useCallback(async () => {
        const isStopped = await run(stop)
        // Closing the sheet while the switch confirms calls the removal off.
        if (!isStopped || !isMountedRef.current) return
        if (otherNetwork === undefined) {
            onContinue()
            return
        }
        setStoppedNetworks(stopped => [...stopped, networkId])
    }, [run, stop, onContinue, otherNetwork, networkId])

    return {
        isStopping,
        networkToSwitchTo: isOnSelected
            ? undefined
            : getChainDescriptor(chainId).networks.find(
                  ({ id }) => id === otherNetwork,
              )?.displayName,
        handleStopAndContinue,
    }
}
