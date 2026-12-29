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

import { useCallback, useMemo } from 'react'
import { hdPathOn } from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { hasPeraService } from '@perawallet/wallet-core-config'
import type { Optional } from '@perawallet/wallet-core-shared'
import type { SheetOption } from '@components/SheetOptionRow'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useCapability } from '@hooks/useCapability'
import { useLanguage } from '@hooks/useLanguage'
import type { AccountChainSectionProps } from '@modules/accounts'

export type UseEthereumAccountSectionResult = {
    options: SheetOption[]
    derivationPath: Optional<string>
}

// The list needs no signer: a watch account can see its approvals, just not revoke them.
// Hidden where the backend doesn't serve approvals, since the list can't load there.
const useHasTokenApprovals = (scope: ChainScope): boolean => {
    const hasCapability = useCapability({
        chain: { chainId: scope.chainId, capability: 'tokenApprovals' },
    })
    return hasCapability && hasPeraService(scope, 'approvals')
}

export const useHasEthereumAccountSection = ({
    account,
    scope,
}: AccountChainSectionProps): boolean => {
    const hasTokenApprovals = useHasTokenApprovals(scope)
    return hasTokenApprovals || hdPathOn(account, scope.chainId) !== undefined
}

export const useEthereumAccountSection = ({
    account,
    scope,
    onClose,
}: AccountChainSectionProps): UseEthereumAccountSectionResult => {
    const { t } = useLanguage()
    const navigation = useAppNavigation()
    const hasTokenApprovals = useHasTokenApprovals(scope)

    const handleOpenTokenApprovals = useCallback(() => {
        onClose()
        navigation.navigate('TokenApprovals', { accountId: account.id, scope })
    }, [onClose, navigation, account.id, scope])

    const options = useMemo(
        (): SheetOption[] =>
            hasTokenApprovals
                ? [
                      {
                          id: 'token-approvals',
                          icon: 'shield-check',
                          title: t('account_options.token_approvals'),
                          onPress: handleOpenTokenApprovals,
                      },
                  ]
                : [],
        [hasTokenApprovals, t, handleOpenTokenApprovals],
    )

    return { options, derivationPath: hdPathOn(account, scope.chainId) }
}
