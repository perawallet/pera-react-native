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

import { useState } from 'react'
import {
    i18nKey,
    type ChainId,
    type I18nKey,
} from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { PWSheetLayout, PWSwitch, PWText, PWView } from '@components/core'
import { SEARCH_SCOPES, type SearchScope } from '@perawallet/wallet-core-search'
import { FilterSelection, type FilterOption } from '@components/FilterSelection'
import { SheetHeader } from '@modules/bottom-sheet'
import { useLanguage } from '@hooks/useLanguage'
import { useStyles } from './styles'

export type SearchFilterContentProps = {
    scopes: SearchScope[]
    onToggleScope: (scope: SearchScope) => void
    /** No Network section while empty: the wallet is on a single network. */
    chainFilterOptions: FilterOption<Nullable<ChainId>>[]
    selectedChainId: Nullable<ChainId>
    onSelectChain: (chainId: Nullable<ChainId>) => void
}

const SCOPE_LABEL_KEYS: Record<SearchScope, I18nKey> = {
    accounts: i18nKey('search.filter.accounts'),
    contacts: i18nKey('search.filter.contacts'),
    assets: i18nKey('search.filter.assets'),
}

export const SearchFilterContent = ({
    scopes,
    onToggleScope,
    chainFilterOptions,
    selectedChainId,
    onSelectChain,
}: SearchFilterContentProps) => {
    const styles = useStyles()
    const { t } = useLanguage()

    // Static sheet content never sees `scopes` prop updates, so track toggles
    // locally and mirror each change up to the parent.
    const [activeScopes, setActiveScopes] = useState<SearchScope[]>(scopes)

    const handleToggle = (scope: SearchScope) => {
        setActiveScopes(prev =>
            prev.includes(scope)
                ? prev.filter(s => s !== scope)
                : [...prev, scope],
        )
        onToggleScope(scope)
    }

    const [activeChainId, setActiveChainId] =
        useState<Nullable<ChainId>>(selectedChainId)

    const handleSelectChain = (chainId: Nullable<ChainId>) => {
        setActiveChainId(chainId)
        onSelectChain(chainId)
    }

    return (
        <PWSheetLayout
            header={
                <SheetHeader
                    title={t('search.filter.title')}
                    testID='search_filter_sheet'
                />
            }
        >
            <PWView style={styles.body}>
                {SEARCH_SCOPES.map(scope => (
                    <PWView
                        key={scope}
                        style={styles.row}
                    >
                        <PWText variant='body'>
                            {t(SCOPE_LABEL_KEYS[scope])}
                        </PWText>
                        <PWSwitch
                            value={activeScopes.includes(scope)}
                            onValueChange={() => handleToggle(scope)}
                            testID={`search_filter_toggle_${scope}`}
                            accessibilityLabel={t(SCOPE_LABEL_KEYS[scope])}
                        />
                    </PWView>
                ))}
                {chainFilterOptions.length > 0 && (
                    <PWView style={styles.networkSection}>
                        <PWText variant='h4'>
                            {t('search.filter.network')}
                        </PWText>
                        <FilterSelection
                            options={chainFilterOptions}
                            selectedValue={activeChainId}
                            onSelect={handleSelectChain}
                            testID='search_network_filter'
                        />
                    </PWView>
                )}
            </PWView>
        </PWSheetLayout>
    )
}
