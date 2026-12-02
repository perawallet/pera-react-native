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

import type { ReactNode } from 'react'
import { View } from 'react-native'
import { UIEmptyState, UIScreen } from '@components/core'
import { useT } from '../../i18n'
import { AppProviders } from '../../providers/AppProviders'
import { useAppBootstrap, type AppInitError } from '../../useAppBootstrap'
import { useStyles } from './styles'

// A keystore-integrity failure recurs on every launch, so the generic "try
// restarting" copy would send users toward a destructive reinstall.
const ERROR_COPY: Record<AppInitError, { title: string; body: string }> = {
    keystore: {
        title: 'bootstrap.keystore_error.title',
        body: 'bootstrap.keystore_error.body',
    },
    generic: {
        title: 'bootstrap.error.title',
        body: 'bootstrap.error.body',
    },
}

type BootstrapGateProps = { children: ReactNode }

export const BootstrapGate = ({ children }: BootstrapGateProps) => {
    const t = useT()
    const styles = useStyles()
    const {
        bootstrapped,
        persister,
        initError,
        isUpdatingData,
        retryBootstrap,
    } = useAppBootstrap()

    if (bootstrapped && persister) {
        return <AppProviders persister={persister}>{children}</AppProviders>
    }

    const copy = initError ? ERROR_COPY[initError] : undefined

    return (
        <UIScreen>
            <View style={styles.centered}>
                {copy ? (
                    <UIEmptyState
                        icon='alert-triangle'
                        title={t(copy.title)}
                        body={t(copy.body)}
                        actionLabel={t('bootstrap.error.retry')}
                        onAction={retryBootstrap}
                    />
                ) : (
                    <UIEmptyState
                        icon='shield'
                        title={t(
                            isUpdatingData
                                ? 'bootstrap.updating_data'
                                : 'bootstrap.loading',
                        )}
                    />
                )}
            </View>
        </UIScreen>
    )
}
