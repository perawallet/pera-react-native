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

import { PWView } from '@components/core'
import { DerivationPathInfo } from '@components/DerivationPathInfo'
import { SheetOptionRow } from '@components/SheetOptionRow'
import type { AccountChainSectionProps } from '@modules/accounts'
import { EVM_DERIVATION_PATH_HELP_KEY } from '../../derivation-path-help'
import { useStyles } from './styles'
import { useEthereumAccountSection } from './useEthereumAccountSection'

export const EthereumAccountSection = (props: AccountChainSectionProps) => {
    const styles = useStyles()
    const { options, derivationPath } = useEthereumAccountSection(props)

    return (
        <PWView style={styles.container}>
            {options.map(option => (
                <SheetOptionRow
                    key={option.id}
                    option={option}
                />
            ))}
            {derivationPath !== undefined && (
                <PWView style={styles.derivationPath}>
                    <DerivationPathInfo
                        path={derivationPath}
                        helpKey={EVM_DERIVATION_PATH_HELP_KEY}
                    />
                </PWView>
            )}
        </PWView>
    )
}
