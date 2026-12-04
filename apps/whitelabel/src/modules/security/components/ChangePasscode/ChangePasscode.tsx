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

import { UIButton } from '@components/core'
import { useT } from '../../../../i18n'
import { usePinEditView } from '../../hooks/usePinEditView'
import { PinEntry, usePinEntry } from '../PinEntry'

export type ChangePasscodeProps = {
    onChanged: () => void
    onCancel: () => void
}

export const ChangePasscode = ({
    onChanged,
    onCancel,
}: ChangePasscodeProps) => {
    const t = useT()
    const { mode, title, hasError, isDisabled, handlePinComplete, clearError } =
        usePinEditView({ mode: 'change_old', onSuccess: onChanged })
    const { filledCount, handleDigit, handleDelete } = usePinEntry({
        onPinComplete: handlePinComplete,
        resetKey: mode,
        hasError,
        onClearError: clearError,
    })

    return (
        <>
            <PinEntry
                title={title}
                filledCount={filledCount}
                onDigit={handleDigit}
                onDelete={handleDelete}
                errorText={
                    hasError
                        ? t(
                              mode === 'change_old'
                                  ? 'security.pin.wrong'
                                  : 'security.pin.mismatch',
                          )
                        : undefined
                }
                isDisabled={isDisabled}
            />
            <UIButton
                variant='ghost'
                title={t('common.cancel')}
                onPress={onCancel}
                testID='change-passcode-cancel'
            />
        </>
    )
}
