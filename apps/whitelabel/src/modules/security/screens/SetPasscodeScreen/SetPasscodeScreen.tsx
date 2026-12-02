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

import { i18nKey, type I18nKey } from '@perawallet/wallet-core-chain-contract'
import { UIScreen } from '@components/core'
import { useT } from '../../../../i18n'
import { PinEntry } from '../../components/PinEntry'
import {
    useSetPasscodeScreen,
    type SetPasscodeError,
} from './useSetPasscodeScreen'

const ERROR_COPY: Record<SetPasscodeError, I18nKey> = {
    mismatch: i18nKey('security.pin.mismatch'),
    'save-failed': i18nKey('security.pin.save_failed'),
}

export const SetPasscodeScreen = () => {
    const t = useT()
    const { step, filledCount, onDigit, onDelete, error, isSaving } =
        useSetPasscodeScreen()

    return (
        <UIScreen>
            <PinEntry
                title={t(
                    step === 'enter'
                        ? 'security.pin.setup_title'
                        : 'security.pin.confirm_title',
                )}
                filledCount={filledCount}
                onDigit={onDigit}
                onDelete={onDelete}
                errorText={error ? t(ERROR_COPY[error]) : undefined}
                isDisabled={isSaving}
            />
        </UIScreen>
    )
}
