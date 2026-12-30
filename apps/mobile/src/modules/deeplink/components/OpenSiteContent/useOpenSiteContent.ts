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

import { useLanguage } from '@hooks/useLanguage'
import {
    useSiteSafetyGate,
    type UseSiteSafetyGateResult,
} from '@modules/site-safety'

type UseOpenSiteContentParams = {
    url: string
    host: string
}

type UseOpenSiteContentResult = {
    gate: UseSiteSafetyGateResult
    message: string
    /** One prompt says both things, rather than the gate's notice and then it. */
    isPromptAlone: boolean
}

export const useOpenSiteContent = ({
    url,
    host,
}: UseOpenSiteContentParams): UseOpenSiteContentResult => {
    const { t } = useLanguage()
    const gate = useSiteSafetyGate({ urls: [url] })
    const isPromptAlone = gate.isUncheckedWarningShown

    return {
        gate,
        message: t(
            isPromptAlone
                ? 'deeplink.open_site.body_unchecked'
                : 'deeplink.open_site.body',
            { host },
        ),
        isPromptAlone,
    }
}
