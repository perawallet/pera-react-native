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

import { useMemo } from 'react'
import { PWText, PWView } from '@components/core'
import {
    decodeArbitraryDataForDisplay,
    type PeraArbitraryDataMessage,
} from '@perawallet/wallet-core-signing'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { useLanguage } from '@hooks/useLanguage'
import { SignedDataWarning } from '../SignedDataWarning'
import { useStyles } from './styles'

export type ArbitraryDataContentProps = {
    request: PeraArbitraryDataMessage
    chainId: ChainId
}

export const ArbitraryDataContent = ({
    request,
    chainId,
}: ArbitraryDataContentProps) => {
    const styles = useStyles()
    const { t } = useLanguage()

    // The bytes actually signed are `MX || decode(data)`. Show the decoded
    // payload prominently — `request.message` is untrusted dApp text that is
    // never signed and must not be mistaken for the signed content. Binary
    // payloads render as a hex dump rather than lossy UTF-8. Memoized:
    // `data` is unbounded dApp input.
    const signedContent = useMemo(
        () => decodeArbitraryDataForDisplay(chainId, request.data),
        [request.data, chainId],
    )

    return (
        <PWView style={styles.container}>
            <PWView style={styles.section}>
                <PWText
                    variant='captionMedium'
                    style={styles.sectionLabel}
                >
                    {t('signing.arbitrary_data_view.data_label')}
                </PWText>
                <PWView style={styles.dataBox}>
                    <PWText variant='mono'>
                        {signedContent.kind === 'text'
                            ? signedContent.text
                            : signedContent.hex}
                    </PWText>
                </PWView>
                {signedContent.kind === 'hex' && <SignedDataWarning />}
            </PWView>

            {!!request.message && (
                <PWView style={styles.section}>
                    <PWText
                        variant='captionMedium'
                        style={styles.untrustedLabel}
                    >
                        {t(
                            'signing.arbitrary_data_view.untrusted_message_label',
                        )}
                    </PWText>
                    <PWText
                        variant='bodyCompact'
                        style={styles.untrustedMessage}
                    >
                        {request.message}
                    </PWText>
                </PWView>
            )}
        </PWView>
    )
}
