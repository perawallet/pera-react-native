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

import { makeStyles } from '@rneui/themed'

export const useDetailsViewStyles = makeStyles(theme => ({
    titleSection: {
        alignItems: 'center',
        gap: theme.spacing.md,
    },
    description: {
        textAlign: 'center',
    },
    section: {
        borderBottomWidth: theme.borders.sm,
        borderBottomColor: theme.colors.layerGrayLightest,
        paddingVertical: theme.spacing.lg,
        gap: theme.spacing.md,
    },
    resources: {
        gap: theme.spacing.xs,
    },
    errorText: {
        color: theme.colors.negative,
    },
}))

export const useSummaryViewStyles = makeStyles(theme => ({
    container: {
        flexGrow: 1,
    },
    messageContainer: {
        flexGrow: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: theme.spacing.md,
    },
    title: {
        textAlign: 'center',
    },
    description: {
        textAlign: 'center',
    },
    rows: {
        alignSelf: 'stretch',
    },
    rowValue: {
        flexShrink: 1,
        textAlign: 'right',
    },
    statementContainer: {
        alignItems: 'center',
        gap: theme.spacing.xs,
        marginTop: theme.spacing.lg,
    },
    statementLabel: {
        color: theme.colors.textGray,
    },
    accountContainer: {
        alignItems: 'center',
        gap: theme.spacing.md,
        marginTop: theme.spacing.xxl,
    },
    onBehalfOf: {
        textAlign: 'center',
    },
    detailsContainer: {
        alignItems: 'flex-start',
    },
}))
