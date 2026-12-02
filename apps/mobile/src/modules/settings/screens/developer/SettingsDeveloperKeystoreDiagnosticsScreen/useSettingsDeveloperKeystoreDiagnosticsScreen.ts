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
import { useCallback, useState } from 'react'
import { useAllAccounts } from '@perawallet/wallet-core-accounts'
import {
    scrubLegacyPayloadSecrets,
    useMigrationGateStore,
} from '@perawallet/wallet-core-migrate'
import {
    collectKeystoreDiagnostics,
    getProvider,
} from '@perawallet/wallet-extension-provider'
import { describeLegacySecretRead } from '@perawallet/wallet-extension-platform'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { useClipboard } from '@hooks/useClipboard'
import { shareText } from '@utils/shareText'
import { diagnoseAccounts } from './diagnoseAccounts'

export type UseSettingsDeveloperKeystoreDiagnosticsScreenResult = {
    isRunning: boolean
    /** The report as JSON, or the reason it could not be built. */
    report: Nullable<string>
    /** One line per account: its verdict. */
    summary: string[]
    run: () => void
    copy: () => void
    share: () => void
}

const errorText = (error: unknown): string =>
    error instanceof Error ? `${error.name}: ${error.message}` : String(error)

// Whether the Pera 6 store still holds each wallet's entropy: the one other
// place a missing entropy record can be restored from. Reading it can raise
// Face ID on a device that sealed Pera 6 items behind it.
const readLegacyState = async (): Promise<Record<string, unknown>> => {
    const { migration } = getProvider()
    try {
        if (!(await migration.hasLegacyData())) return { hasLegacyData: false }
        const data = await migration.getLegacyData()
        try {
            return {
                hasLegacyData: true,
                accounts: data.accounts.length,
                undecodableAccounts: data.undecodableAccounts.length,
                hdWallets: data.hdSeeds.map(wallet => ({
                    walletId: wallet.walletId,
                    entropy: describeLegacySecretRead(wallet.entropy),
                    addresses: wallet.keys.map(key => key.address),
                })),
            }
        } finally {
            scrubLegacyPayloadSecrets(data)
        }
    } catch (error) {
        return { error: errorText(error) }
    }
}

export const useSettingsDeveloperKeystoreDiagnosticsScreen =
    (): UseSettingsDeveloperKeystoreDiagnosticsScreenResult => {
        const [isRunning, setIsRunning] = useState(false)
        const [report, setReport] = useState<Nullable<string>>(null)
        const [summary, setSummary] = useState<string[]>([])
        const { copyToClipboard } = useClipboard()
        const storedAccounts = useAllAccounts()
        const legacyWipeBlock = useMigrationGateStore(
            state => state.legacyWipeBlock,
        )
        const needsMigration = useMigrationGateStore(
            state => state.needsMigration,
        )

        const run = useCallback(() => {
            setIsRunning(true)
            void (async () => {
                try {
                    const keystore = await collectKeystoreDiagnostics()
                    const accounts = diagnoseAccounts(storedAccounts, keystore)
                    const { deviceInfo } = getProvider()
                    setSummary(
                        accounts.map(
                            account =>
                                `${account.chains[0]?.address.slice(0, 8) ?? account.accountId} (${account.custody}): ${account.verdict}` +
                                (account.strandedEntropyKeys.length > 0
                                    ? ' — old-layout entropy record found'
                                    : ''),
                        ),
                    )
                    setReport(
                        JSON.stringify(
                            {
                                generatedAt: new Date().toISOString(),
                                app: {
                                    version: deviceInfo.getAppVersion(),
                                    platform: deviceInfo.getDevicePlatform(),
                                },
                                accounts,
                                legacy: await readLegacyState(),
                                migrationGate: {
                                    legacyWipeBlock,
                                    needsMigration,
                                },
                                keystore,
                            },
                            null,
                            2,
                        ),
                    )
                } catch (error) {
                    setSummary([])
                    setReport(`Diagnostics failed: ${errorText(error)}`)
                } finally {
                    setIsRunning(false)
                }
            })()
        }, [storedAccounts, legacyWipeBlock, needsMigration])

        const copy = useCallback(() => {
            if (report) void copyToClipboard(report)
        }, [report, copyToClipboard])

        const share = useCallback(() => {
            if (!report) return
            void shareText({
                message: report,
                title: 'Pera keystore diagnostics',
            }).catch(() => undefined)
        }, [report])

        return { isRunning, report, summary, run, copy, share }
    }
