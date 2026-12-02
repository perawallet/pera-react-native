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

import { UIButton, UIEmptyState, UIScreen, UIView } from '@components/core'
import { useT } from '../../../../i18n'
import { useResultScreen } from './useResultScreen'
import { useStyles } from './styles'

// A spinner only: nothing can be done until the send settles.
const WAIT = () => {}

// No back button: the screen only leaves through its own actions.
export const ResultScreen = () => {
    const t = useT()
    const styles = useStyles()
    const { status, error, canRetry, retry, viewTransaction, done } =
        useResultScreen()

    const renderBody = () => {
        if (status === 'processing') {
            return (
                <UIEmptyState
                    icon='arrow-up-right'
                    title={t('send.result.processing_title')}
                    body={t('send.result.processing_body')}
                />
            )
        }
        if (status === 'success') {
            return (
                <UIEmptyState
                    icon='check'
                    title={t('send.result.success_title')}
                    body={t('send.result.success_body')}
                    actionLabel={t('send.result.view_transaction')}
                    onAction={viewTransaction}
                />
            )
        }
        return (
            <UIEmptyState
                icon='alert-triangle'
                title={error ? t(error.title, error.params ?? {}) : ''}
                body={error ? t(error.body, error.params ?? {}) : undefined}
            />
        )
    }

    const renderFooter = () => {
        if (status === 'processing') {
            return (
                <UIButton
                    title={t('send.result.processing_title')}
                    onPress={WAIT}
                    isLoading
                />
            )
        }
        return (
            <UIView style={styles.actions}>
                {canRetry ? (
                    <UIButton
                        title={t('send.result.back_to_review')}
                        variant='secondary'
                        onPress={retry}
                        testID='send-result-retry'
                    />
                ) : null}
                <UIButton
                    title={t('send.result.done')}
                    onPress={done}
                    testID='send-result-done'
                />
            </UIView>
        )
    }

    return <UIScreen footer={renderFooter()}>{renderBody()}</UIScreen>
}
