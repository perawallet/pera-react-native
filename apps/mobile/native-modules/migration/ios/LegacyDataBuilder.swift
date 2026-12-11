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

import Foundation

final class LegacyDataBuilder {

    private let resolver: AppGroupResolver
    private let keychain: KeychainReader

    init(
        resolver: AppGroupResolver = .shared,
        keychain: KeychainReader = KeychainReader()
    ) {
        self.resolver = resolver
        self.keychain = keychain
    }

    /// Never throws: a read that could not be made is a `failed` entry in the payload, which JS decides on.
    func build() -> [String: Any] {
        let selection = LegacyStoreSelection.select(
            LegacyStoreSelection.inspect(resolver.locatedStoreCandidates(), resolver: resolver)
        )
        let selected = selection.selected
        let userBlob: LegacyUserBlob.User? = {
            guard case .read(let user)? = selected?.user else { return nil }
            return user
        }()

        let defaultsReader = selected.map { _ in UserDefaultsReader() }
        let prefs = defaultsReader?.read() ?? UserDefaultsReader.Preferences()
        let tooltips = defaultsReader?.readTooltips() ?? UserDefaultsReader.Tooltips()
        let dismissedBannerIds = defaultsReader?.readDismissedBannerIds() ?? []

        let accounts = userBlob?.accounts ?? []
        let walletNames = userBlob?.walletNames ?? [:]

        // With nothing selected nothing else is read, and each collection repeats the accounts status.
        let notRead = selection.accounts.map { _ in 0 }
        let contacts: LegacyRead<ReadRows<SqliteReader.ContactRow>>
        let passkeys: LegacyRead<ReadRows<SqliteReader.PasskeyRow>>
        let wcHistory: LegacyRead<Data>
        let wcSessions: LegacyRead<ReadRows<SqliteReader.WCSessionListEntry>>
        if let reader = selected?.reader {
            contacts = reader.readContacts()
            passkeys = reader.readPasskeys()
            wcHistory = reader.readWalletConnectHistoryBlob()
            wcSessions = reader.readWalletConnectV1Sessions()
        } else {
            contacts = notRead.map { _ in ReadRows(rows: [], skipped: 0) }
            passkeys = notRead.map { _ in ReadRows(rows: [], skipped: 0) }
            wcHistory = notRead.map { _ in Data() }
            wcSessions = notRead.map { _ in ReadRows(rows: [], skipped: 0) }
        }

        var out = BridgeMap()
        out.putInt("schemaVersion", LegacyMigrationConstants.schemaVersion)
        out.putString("sourcePlatform", LegacyMigrationConstants.sourcePlatform)
        out.putRaw("preferences", buildPreferences(prefs, selection: selection))
        out.putRaw("auth", buildAuth(selection: selection))
        out.putRaw("accounts", AccountsBuilder.compose(
            accounts: accounts,
            keychain: keychain
        ))
        out.putRaw("hdWallets", HdWalletsBuilder.compose(
            accounts: accounts,
            walletNames: walletNames,
            keychain: keychain
        ))
        out.putRaw("contacts", ContactsBuilder.compose(rows: Self.rows(of: contacts)))
        out.putRaw("notificationFilters", NotificationsBuilder.compose(accounts: accounts))
        out.putRaw("walletConnectV1", WalletConnectBuilder.composeV1Sessions(Self.rows(of: wcSessions)))
        out.putRaw("walletConnectV2", [Any]())
        out.putRaw("passkeys", PasskeysBuilder.compose(rows: Self.rows(of: passkeys)))
        out.putRaw("walletConnectHistoryBlob", WalletConnectBuilder.composeHistoryBlob(Self.value(of: wcHistory)))
        out.putRaw("deviceIdentifiers", buildDeviceIdentifiers(userBlob: userBlob, prefs: prefs))
        out.putRaw("tooltipPreferences", buildTooltipPreferences(tooltips))
        out.putRaw("dismissedBanners", buildDismissedBanners(dismissedBannerIds))
        out.putRaw("reads", buildReads(
            selection: selection,
            contacts: contacts,
            passkeys: passkeys,
            wcHistory: wcHistory,
            wcSessions: wcSessions
        ))
        return out.dict
    }

    private static func rows<Row>(of read: LegacyRead<ReadRows<Row>>) -> [Row] {
        if case .read(let result) = read { return result.rows }
        return []
    }

    private static func value<Value>(of read: LegacyRead<Value>) -> Value? {
        if case .read(let value) = read { return value }
        return nil
    }

    private static func skipped<Row>(of read: LegacyRead<ReadRows<Row>>) -> Int {
        if case .read(let result) = read { return result.skipped }
        return 0
    }

    private func buildReads(
        selection: LegacyStoreSelection,
        contacts: LegacyRead<ReadRows<SqliteReader.ContactRow>>,
        passkeys: LegacyRead<ReadRows<SqliteReader.PasskeyRow>>,
        wcHistory: LegacyRead<Data>,
        wcSessions: LegacyRead<ReadRows<SqliteReader.WCSessionListEntry>>
    ) -> [String: Any] {
        var m = BridgeMap()
        m.putRaw("storeCandidates", selection.inspected.map { store -> [String: Any] in
            var c = BridgeMap()
            c.putString("location", store.candidate.location.rawValue)
            c.putRead("accountCount", store.accountCount) { $0 }
            return c.dict
        })
        m.putString("selectedStore", selection.selected?.candidate.location.rawValue)
        m.putRead("accounts", selection.accounts) { $0 }
        m.putRead("contacts", contacts) { $0.rows.count }
        m.putRead("passkeys", passkeys) { $0.rows.count }
        m.putRead("walletConnectV1", wcSessions) { $0.rows.count }
        m.putRead("walletConnectHistory", wcHistory) { $0.count }
        var skipped = BridgeMap()
        skipped.putInt("contacts", Self.skipped(of: contacts))
        skipped.putInt("passkeys", Self.skipped(of: passkeys))
        skipped.putInt("walletConnectV1", Self.skipped(of: wcSessions))
        m.putRaw("skippedRows", skipped.dict)
        return m.dict
    }

    private func buildDismissedBanners(_ ids: [String]) -> [String: Any] {
        var m = BridgeMap()
        m.putRaw("bannerIds", ids)
        return m.dict
    }

    private func buildTooltipPreferences(_ t: UserDefaultsReader.Tooltips) -> [String: Any] {
        var m = BridgeMap()
        m.putBool("qrTooltipSeen", t.qrTooltipSeen)
        m.putBool("copyAddressTooltipSeen", t.copyAddressTooltipSeen)
        m.putBool("copyAddressPromoSeen", t.copyAddressPromoSeen)
        m.putBool("transactionTutorialSeen", t.transactionTutorialSeen)
        m.putBool("privacyModeTooltipSeen", t.privacyModeTooltipSeen)
        m.putBool("jointAccountDisclaimerSeen", t.jointAccountDisclaimerSeen)
        m.putBool("walletConnectWarningSeen", t.walletConnectWarningSeen)
        m.putBool("swapIntroSeen", t.swapIntroSeen)
        m.putBool("giftCardsIntroSeen", t.giftCardsIntroSeen)
        m.putBool("ledgerPairingWarningSeen", t.ledgerPairingWarningSeen)
        m.putBool("transactionInfoDismissed", t.transactionInfoDismissed)
        return m.dict
    }

    private func buildPreferences(
        _ p: UserDefaultsReader.Preferences,
        selection: LegacyStoreSelection
    ) -> [String: Any] {
        var m = BridgeMap()
        m.putString("theme", p.theme)
        m.putString("currency", p.currency)
        m.putInt("termsAcceptedVersion", p.termsAcceptedVersion)

        m.putBool("biometricEnabled", biometricEnabled(selection: selection))

        m.putBool("privacyMode", p.privacyMode)
        m.putInt("lockAttemptCount", p.lockAttemptCount)
        m.putLongString("lockPenaltyRemainingMs", p.lockPenaltyRemainingMs)
        m.putLongString("notificationRefreshTimestampMs", p.notificationRefreshTimestampMs)
        m.putInt("copyAddressCount", p.copyAddressCount)

        m.putBool("assetFilterZeroBalance", p.assetFilterZeroBalance)
        m.putBool("assetFilterDisplayNFT", p.assetFilterDisplayNFT)
        m.putBool("assetFilterDisplayOptedInNFT", p.assetFilterDisplayOptedInNFT)
        m.putBool("collectibleFilterNotOwned", p.collectibleFilterNotOwned)
        m.putBool("nftFilterDisplayWatchAccountNFTs", p.nftFilterDisplayWatchAccountNFTs)
        m.putString("nftListingViewType", p.nftListingViewType)

        m.putString("accountSortPreference", PreferencesNormalizer.accountSort(
            p.accountSortRawDisplayName
        ))
        m.putString("assetSortPreference", PreferencesNormalizer.assetSort(
            p.assetSortRawDisplayName
        ))
        m.putString("collectibleSortPreference", PreferencesNormalizer.collectibleSort(
            p.collectibleSortRawDisplayName
        ))

        m.putString("swapLastUsedAddress", p.swapLastUsedAddress)
        m.putBool("swapUseLocalCurrency", p.swapUseLocalCurrency)
        m.putRaw("swapSlippageTolerance", NSNull())
        m.putBool("swapTermsAccepted", p.swapTermsAccepted)

        m.putBool("pinSetupPromptDismissed", p.pinSetupPromptDismissed)

        m.putRaw("rawFlags", p.rawFlags)
        return m.dict
    }

    /// An absent flag is off; a flag that could not be read is unknown, never off.
    private func biometricEnabled(selection: LegacyStoreSelection) -> Bool? {
        guard selection.selected != nil else {
            if case .failed = selection.accounts { return nil }
            return false
        }
        switch keychain.readBiometricEnabled() {
        case .read(let enabled): return enabled
        case .absent: return false
        case .failed: return nil
        }
    }

    private func buildAuth(selection: LegacyStoreSelection) -> [String: Any] {
        var m = BridgeMap()
        let pin: LegacyRead<Data> = selection.selected != nil
            ? keychain.readPin()
            : selection.accounts.map { _ in Data() }
        m.putRead("pin", pin) { $0.base64EncodedString() }
        return m.dict
    }

    private func buildDeviceIdentifiers(
        userBlob: LegacyUserBlob.User?,
        prefs: UserDefaultsReader.Preferences
    ) -> [String: Any] {
        var m = BridgeMap()
        m.putString("notificationUserId", userBlob?.notificationUserId)
        m.putString("mainnetDeviceId", userBlob?.deviceIDOnMainnet)
        m.putString("testnetDeviceId", userBlob?.deviceIDOnTestnet)
        m.putLongString("lastSeenNotificationId", prefs.lastSeenNotificationId)
        m.putString("legacyFallbackDeviceId", userBlob?.deviceId)
        return m.dict
    }
}

enum PreferencesNormalizer {

    static func accountSort(_ raw: String?) -> String? {
        guard let raw = raw else { return nil }
        switch raw {
        case "Manually":                  return "manual"
        case "Alphabetically A to Z":     return "alphabeticalAsc"
        case "Alphabetically Z to A":     return "alphabeticalDesc"
        case "Lowest Value to Highest":   return "balanceAsc"
        case "Highest Value to Lowest":   return "balanceDesc"
        default:                          return nil
        }
    }

    static func assetSort(_ raw: String?) -> String? {
        guard let raw = raw else { return nil }
        switch raw {
        case "Alphabetically A to Z":     return "alphabeticalAsc"
        case "Alphabetically Z to A":     return "alphabeticalDesc"
        case "Lowest Value to Highest":   return "balanceAsc"
        case "Highest Value to Lowest":   return "balanceDesc"
        default:                          return nil
        }
    }

    static func collectibleSort(_ raw: String?) -> String? {
        guard let raw = raw else { return nil }
        switch raw {
        case "Alphabetically A to Z":     return "titleAsc"
        case "Alphabetically Z to A":     return "titleDesc"
        case "Oldest to Newest":          return "oldestFirst"
        case "Newest to Oldest":          return "newestFirst"
        default:                          return nil
        }
    }
}
