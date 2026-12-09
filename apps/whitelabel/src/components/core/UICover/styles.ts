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

import { StyleSheet } from 'react-native'
import { makeStyles } from '@rneui/themed'

export const useStyles = makeStyles(theme => ({
    content: {
        flex: 1,
    },
    // Opacity, not `display: none`: Yoga's hidden-subtree pass does not
    // terminate over a deep tree and hangs the JS thread in one Fabric commit.
    // Pointer events off because the invisible content is still hit-testable.
    hidden: {
        opacity: 0,
        pointerEvents: 'none',
    },
    // Opaque and after the content in paint order, so nothing under it shows;
    // inline rather than a Modal so lock and unlock swap in the same commit.
    cover: {
        ...StyleSheet.absoluteFill,
        backgroundColor: theme.colors.background,
    },
}))
