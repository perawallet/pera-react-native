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

import { ConfirmActionContent } from '@components/ConfirmActionContent'
import { useLanguage } from '@hooks/useLanguage'
import { useBottomSheetResult } from '@modules/bottom-sheet'
import { SiteSafetyGate } from '@modules/site-safety'
import { useOpenSiteContent } from './useOpenSiteContent'

export type OpenSiteContentProps = {
    url: string
    /** The punycode form, so a homoglyph can't pass for the real site. */
    host: string
}

/** Resolves true once the user agrees to open a site a link points to. */
export const OpenSiteContent = ({ url, host }: OpenSiteContentProps) => {
    const { t } = useLanguage()
    const { dismiss } = useBottomSheetResult<boolean>()
    const { gate, message, isPromptAlone } = useOpenSiteContent({ url, host })

    const prompt = (
        <ConfirmActionContent
            icon='globe'
            title={t('deeplink.open_site.title')}
            message={message}
            confirmLabel={t('deeplink.open_site.confirm')}
            cancelLabel={t('common.cancel.label')}
            confirmTestID='open_site_confirm_button'
            cancelTestID='open_site_cancel_button'
        />
    )

    if (isPromptAlone) return prompt

    return (
        <SiteSafetyGate
            gate={gate}
            onReject={dismiss}
        >
            {prompt}
        </SiteSafetyGate>
    )
}
