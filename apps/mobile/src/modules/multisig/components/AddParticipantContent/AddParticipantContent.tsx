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

import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import { PWText, PWToolbar, PWTouchableIcon, PWView } from '@components/core'
import { AddressSearchView } from '@components/AddressSearchView'
import { LoadingView } from '@components/LoadingView'
import { useLanguage } from '@hooks/useLanguage'
import { useAddParticipantContent } from './useAddParticipantContent'
import { useStyles } from './styles'
import { canBeMultisigParticipant } from '../../utils/participantEligibility'

export type AddParticipantContentProps = {
    chainId: ChainId
}

export const AddParticipantContent = ({
    chainId,
}: AddParticipantContentProps) => {
    const styles = useStyles()
    const { t } = useLanguage()
    const scope = useSelectedScope(chainId)
    const { handleSelected, dismiss, isVerifyingName } =
        useAddParticipantContent({ scope })

    return (
        <PWView style={styles.container}>
            <PWToolbar
                left={
                    <PWTouchableIcon
                        name='cross'
                        variant='primary'
                        size='md'
                        onPress={dismiss}
                        accessibilityLabel={t('common.close.label')}
                        testID='add_participant_close'
                    />
                }
                center={
                    <PWText
                        variant='h4'
                        style={styles.title}
                    >
                        {t('multisig.add_participant.title')}
                    </PWText>
                }
                paddingStyle='dense'
            />
            {isVerifyingName ? (
                <LoadingView variant='circle' />
            ) : (
                <AddressSearchView
                    onSelected={handleSelected}
                    scope={scope}
                    accountFilter={account =>
                        canBeMultisigParticipant(account, chainId)
                    }
                    showAllContactsWhenEmpty
                    inBottomSheet
                    showAddIcon
                    showAccountBalance
                />
            )}
        </PWView>
    )
}
