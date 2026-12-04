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
import { useStyles } from './styles'

export type UICoverProps = {
    // Truthy covers the content: it stays mounted but can't be seen, tapped or
    // read by a screen reader until the cover goes.
    cover?: ReactNode
    children: ReactNode
}

export const UICover = ({ cover, children }: UICoverProps) => {
    const styles = useStyles()
    const isCovered = Boolean(cover)

    return (
        <>
            <View
                // Toggling opacity and pointer events flattens or unflattens a
                // collapsable node on Fabric, which reparents the whole subtree
                // mid-commit and can crash with `addViewAt`.
                collapsable={false}
                style={[styles.content, isCovered && styles.hidden]}
                aria-hidden={isCovered}
            >
                {children}
            </View>
            {isCovered ? <View style={styles.cover}>{cover}</View> : null}
        </>
    )
}
