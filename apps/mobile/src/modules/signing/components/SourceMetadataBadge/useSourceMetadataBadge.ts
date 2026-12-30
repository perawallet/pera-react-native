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

import {
    isSameOrigin,
    originOf,
    stripUrlScheme,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    resolveDisplayableVerificationTier,
    useProjectByUrlQuery,
} from '@perawallet/wallet-core-projects'
import {
    useSigningRequest,
    type SignRequestSource,
} from '@perawallet/wallet-core-signing'
import {
    canShowSiteAsVerified,
    isSiteFlagged,
    useSiteSafetyQuery,
} from '@perawallet/wallet-core-site-safety'
import { useLanguage } from '@hooks/useLanguage'
import { getPreferredDappIcon } from '@modules/walletconnect'
import { toPeerDisplayText } from '@utils/peerDisplay'
import { useSignRequestScope } from '../../hooks/useSignRequestScope'

const siteKeyOf = (value?: string): Optional<string> =>
    stripUrlScheme(value)?.replace(/\/+$/, '').toLowerCase()

export const useSourceMetadataBadge = (
    metadata: SignRequestSource,
    verifiedOrigin?: string,
) => {
    const { currentRequest } = useSigningRequest()
    const scope = useSignRequestScope(currentRequest)
    const { t } = useLanguage()
    const { data: project } = useProjectByUrlQuery({
        scope,
        url: metadata.url,
        isEnabled: !!metadata.url,
    })

    const displayIcon = getPreferredDappIcon(metadata.icons) ?? project?.logoPng
    const displayName =
        toPeerDisplayText(metadata.name ?? project?.name) || undefined

    // Same inputs as the sign gate, so this reads its cached verdict.
    const attestedOrigin = metadata.verification?.verifiedOrigin
    const { verdict } = useSiteSafetyQuery({
        urls: [verifiedOrigin, attestedOrigin, metadata.url],
        isFlaggedByWalletConnectVerify:
            metadata.verification?.status === 'scam',
        isEnabled: !!(metadata.url || verifiedOrigin || attestedOrigin),
    })

    // The lookup key (metadata.url) is peer-asserted, so a `verified` tier is
    // trusted only against the platform-observed origin.
    const verificationTier = resolveDisplayableVerificationTier(
        project,
        canShowSiteAsVerified(verdict) ? verifiedOrigin : undefined,
        isSiteFlagged(verdict),
    )

    const url = useMemo(() => stripUrlScheme(metadata.url), [metadata.url])

    // A name that is the host would repeat it in the badge; the view keeps it as its heading.
    const isNameShown =
        !!displayName && siteKeyOf(displayName) !== siteKeyOf(url)

    // The name and url above are what the dApp claims about itself.
    const requestOriginLabel =
        verifiedOrigin && !isSameOrigin(verifiedOrigin, metadata.url)
            ? t('dapp.approval.request_origin', {
                  origin: stripUrlScheme(
                      originOf(verifiedOrigin) ?? verifiedOrigin,
                  ),
              })
            : undefined

    return {
        displayIcon,
        displayName,
        isNameShown,
        url,
        verificationTier,
        requestOriginLabel,
    }
}
