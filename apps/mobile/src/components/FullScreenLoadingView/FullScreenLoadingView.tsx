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

import { PWText, PWView } from '@components/core'
import { LoadingView } from '@components/LoadingView'
import { useStyles } from './styles'

// Full-screen themed loading indicator used wherever the app blocks on a
// startup-style check (boot bootstrap, auto-lock resolution). Shared so these
// back-to-back loading screens render an identical spinner instead of
// flashing between different sizes.
type FullScreenLoadingViewProps = {
    /** Shown under the spinner when the wait has a cause worth naming. */
    message?: string
}

export const FullScreenLoadingView = ({
    message,
}: FullScreenLoadingViewProps) => {
    const styles = useStyles()

    return (
        <PWView style={styles.container}>
            <LoadingView
                variant='circle'
                size='xl'
                style={styles.spinner}
            />
            {message !== undefined && (
                <PWText
                    variant='body'
                    style={styles.message}
                >
                    {message}
                </PWText>
            )}
        </PWView>
    )
}
