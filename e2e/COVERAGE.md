# Device E2E coverage

Which user-facing flow of the mobile app each device scenario proves, and why a flow has no scenario.
`e2e/tools/test_suite_contracts.py` keeps this map in step with the suite: every scenario ID in
`tests/*.robot` must appear below, and every ID below must still exist.

A row is one user journey, not one screen. A scenario covers a journey up to the point it stops; a
journey that can only be driven part of the way says why in its last column. Cases tagged
`needs-funded` or `needs-backend` run only where the environment supplies the wallet or the backend
key (see the [README](README.md#funded-fixtures)).

## Onboarding and import

| Flow                                        | Scenarios                                                                                                                                        | Not on a device because                                                                                                                                                                                        |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Create a wallet                             | `id:onboarding.create.named`, `id:onboarding.create.confetti`                                                                                    |                                                                                                                                                                                                                |
| Import options                              | `id:onboarding.import.options`                                                                                                                   |                                                                                                                                                                                                                |
| Import a Universal wallet (24 words)        | `id:onboarding.import.universal`, `id:onboarding.import.confetti`                                                                                |                                                                                                                                                                                                                |
| Import an Algo25 account (25 words)         | `id:onboarding.import.algo25`, `id:onboarding.import.universal-then-algo25`                                                                      |                                                                                                                                                                                                                |
| Import an account by private key            |                                                                                                                                                  | Offered only on a build with a chain that imports raw keys (Ethereum), and the suite has no private-key fixture.                                                                                               |
| Import the same wallet again                | `id:onboarding.import.reimport-held`, `id:onboarding.import.reimport-go-to-wallet`                                                               |                                                                                                                                                                                                                |
| Import detects and rescans rekeyed accounts | `id:onboarding.import.rekeyed-detected`, `id:onboarding.rescan.after-import`, `id:onboarding.rescan.after-skip`                                  |                                                                                                                                                                                                                |
| Algorand Secure Backup import               | `id:onboarding.import.asb-entry`                                                                                                                 | Past its intro it needs an ASB file from another Pera install, which the app cannot export.                                                                                                                    |
| Ledger pairing and import                   | `id:onboarding.import.ledger-entry`                                                                                                              | Past its intro it needs a Ledger device.                                                                                                                                                                       |
| Pera Web import                             |                                                                                                                                                  | Needs a backup made in Pera Web and its session.                                                                                                                                                               |
| Pera 6 migration                            | `id:migration.pera6.single-account`, `id:migration.pera6.hd-wallet`, `id:migration.pera6.portfolio`, `id:migration.pera6.restart-keeps-accounts` | Android only. iOS skips: the E2E build's bundle id has no Pera 6 App Group in the migration module, so Pera 6 data cannot be planted there. Balances are read, not matched: the planted accounts are unfunded. |
| Recover from a QR code                      |                                                                                                                                                  | A device camera cannot be fed a QR image.                                                                                                                                                                      |
| Confirm Backup Key after a scan restore     |                                                                                                                                                  | Only a scan restore leads to it, and that needs a camera.                                                                                                                                                      |
| Recover from Cloud Backup on Welcome        | `id:cloud-backup.restore.passphrase-and-key`                                                                                                     | The final import from Welcome needs the backend to serve the Cloud Backup flag on a wiped wallet.                                                                                                              |
| Add an account to the wallet                | `id:onboarding.add-account.hd`, `id:onboarding.existing.add-account-offered`, `id:onboarding.add-account.close`                                  |                                                                                                                                                                                                                |
| Pick the wallet an account derives from     | `id:onboarding.add-account.wallet-picker`                                                                                                        |                                                                                                                                                                                                                |
| Name an account                             | `id:onboarding.add-account.name-taken`, `id:onboarding.add-account.name-taken-normalised`, `id:onboarding.add-account.name-cleared`              |                                                                                                                                                                                                                |
| Other add-account options (Algo25, watch)   | `id:onboarding.add-account.other-options`, `id:onboarding.add-account.algo25`, `id:onboarding.add-account.watch`                                 |                                                                                                                                                                                                                |
| Switch the node to testnet                  | `id:onboarding.settings.node-testnet`                                                                                                            |                                                                                                                                                                                                                |
| HD discovery past its index limits          |                                                                                                                                                  | Needs a wallet with activity beyond the scan limits.                                                                                                                                                           |

## Home and accounts

| Flow                                                                         | Scenarios                                                                                                        | Not on a device because                                                                                                        |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Account home panel                                                           | `id:accounts.home.panel`, `id:accounts.portfolio.funded`                                                         |                                                                                                                                |
| Account switcher                                                             | `id:accounts.switcher.controls`, `id:accounts.switcher.select`, `id:accounts.switcher.close`                     |                                                                                                                                |
| Add-account entry from the switcher                                          | `id:accounts.add.open`                                                                                           |                                                                                                                                |
| Account options                                                              | `id:accounts.options.open`, `id:accounts.type-info.sheet`                                                        |                                                                                                                                |
| Rename an account                                                            | `id:accounts.rename.saves`                                                                                       |                                                                                                                                |
| Remove an account                                                            | `id:accounts.remove.cancel`, `id:accounts.remove.confirm`                                                        |                                                                                                                                |
| View the recovery phrase                                                     | `id:accounts.passphrase.reveal`                                                                                  |                                                                                                                                |
| View a private key                                                           |                                                                                                                  | Offered only for an account imported by private key, which the suite never creates.                                            |
| Watch-only account                                                           | `id:accounts.networks.watch-account`                                                                             |                                                                                                                                |
| Networks of an account                                                       | `id:accounts.networks.algorand-expanded`, `id:accounts.structure.chain-icons`, `id:accounts.home.network-filter` |                                                                                                                                |
| Banner carousel                                                              |                                                                                                                  | Banners are campaigns the backend serves.                                                                                      |
| Group transaction list                                                       |                                                                                                                  | Needs a group transaction in the funded account's history.                                                                     |
| Header menu: stealth mode, global search, chart toggle                       |                                                                                                                  | The dropdown rows are text-only with no testID, and the suite locates by testID.                                               |
| Startup prompts (PIN, analytics consent, banner, biometrics, legacy quantum) |                                                                                                                  | Every case dismisses them as they arrive; which one shows depends on app state and backend announcements, so none is asserted. |

## Assets and collectibles

| Flow                                | Scenarios                                                                                                                           | Not on a device because                            |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Asset detail                        | `id:assets.detail.algo`                                                                                                             |                                                    |
| Add an asset by search              | `id:assets.add.search`, `id:assets.add.network-chips`, `id:assets.opt-in.confirmation`                                              |                                                    |
| Opt in and out of an asset          | `id:assets.opt-in.execute`, `id:assets.opt-out.execute`                                                                             |                                                    |
| Manage assets: sort, filter, remove | `id:assets.manage.open`, `id:assets.sort.apply`, `id:assets.filter.apply`, `id:assets.manage.remove`, `id:assets.remove.select-all` |                                                    |
| Collectible detail                  | `id:assets.collectible.detail`                                                                                                      |                                                    |
| Collectible full-screen media       |                                                                                                                                     | The testnet fixture NFT carries no media.          |
| Hide tokens                         |                                                                                                                                     | Needs a token the wallet holds, which needs funds. |

## Send and receive

| Flow                           | Scenarios                                                                                                                       | Not on a device because                                                                                        |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Receive from an account        | `id:receive.qr.open`, `id:receive.address.copy`, `id:receive.address.share`                                                     |                                                                                                                |
| Receive from the Menu          | `id:receive.menu.account-qr`                                                                                                    |                                                                                                                |
| Send: asset, amount, recipient | `id:send.asset.list`, `id:send.amount.open`, `id:send.amount.numpad`, `id:send.amount.max`, `id:send.recipient.excludes-sender` | The scenarios skip without the funded testnet wallet.                                                          |
| Send: confirm and submit       | `id:send.confirm.reach`, `id:send.execute.testnet`                                                                              |                                                                                                                |
| Send's inbox summary           |                                                                                                                                 | Needs an inbox transfer staged by another funded wallet.                                                       |
| Address-poisoning warnings     |                                                                                                                                 | Needs a valid address sharing a known address's leading and trailing characters, which takes address grinding. |

## History and notifications

| Flow                                  | Scenarios                                                                                    | Not on a device because                                                                  |
| ------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Account tabs and the empty states     | `id:transactions.tabs.switch`, `id:transactions.history.empty`, `id:transactions.nfts.empty` |                                                                                          |
| History rows and transaction detail   | `id:transactions.history.rows`, `id:transactions.detail.open`                                |                                                                                          |
| History date filter                   | `id:transactions.history.date-filter`                                                        | History type filtering is offered only where history is not cached, which Algorand's is. |
| Notifications center                  | `id:transactions.notifications.open`, `id:transactions.notifications.rows`                   |                                                                                          |
| Inbox                                 | `id:transactions.inbox.empty`                                                                |                                                                                          |
| Mark all notifications read           |                                                                                              | Needs unread server notifications the suite cannot trigger.                              |
| ARC-59 asset inbox claim and reject   |                                                                                              | Single and bulk claims need an inbox transfer staged by another funded wallet.           |
| Address-poisoning warnings in History |                                                                                              | Needs a valid address sharing a known address's leading and trailing characters.         |

## Swap

| Flow                  | Scenarios                                                                                                                                                                                                                          | Not on a device because                                                 |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Open the swap form    | `id:swap.form.open`, `id:swap.form.info-support`, `id:swap.form.balance-shown`                                                                                                                                                     |                                                                         |
| Swap account          | `id:swap.account.shown`                                                                                                                                                                                                            |                                                                         |
| Pay asset picker      | `id:swap.asset.pay-select`, `id:swap.asset.pay-held-only`, `id:swap.asset.pay-chain-filter-networks`, `id:swap.asset.pay-chain-filter-absent`                                                                                      |                                                                         |
| Receive asset picker  | `id:swap.asset.receive-picker-open`, `id:swap.asset.receive-select`, `id:swap.asset.receive-unset`, `id:swap.asset.receive-lists-usdc`, `id:swap.asset.receive-chain-filter-networks`, `id:swap.asset.receive-chain-filter-absent` |                                                                         |
| Asset search and flip | `id:swap.asset.search-any-case`, `id:swap.asset.search-no-match`, `id:swap.asset.flip`                                                                                                                                             |                                                                         |
| Amount entry          | `id:swap.form.zero-no-cta`, `id:swap.form.non-numeric-no-cta`, `id:swap.form.clear-resets`, `id:swap.form.max-empty-account`, `id:swap.form.insufficient-balance`                                                                  |                                                                         |
| Quote                 | `id:swap.quote.receive-populated`, `id:swap.quote.cta-shown`, `id:swap.quote.decimal-precision`                                                                                                                                    |                                                                         |
| Swap settings         | `id:swap.config.slippage-preset`, `id:swap.config.slippage-custom`, `id:swap.config.slippage-out-of-range`, `id:swap.config.balance-preset`, `id:swap.config.balance-custom`, `id:swap.config.local-currency`                      |                                                                         |
| Provider choice       | `id:swap.provider.row-shown`, `id:swap.provider.price-per-row`, `id:swap.provider.persists-reopen`, `id:swap.provider.dismiss-discards`                                                                                            |                                                                         |
| Confirm a swap        | `id:swap.confirm.details`, `id:swap.confirm.fee-lines`, `id:swap.confirm.min-received`, `id:swap.confirm.price-impact-warning`, `id:swap.confirm.cross-chain-route`                                                                |                                                                         |
| Execute a swap        | `id:swap.exec.algo-to-usdc`                                                                                                                                                                                                        | Real funds: only with an explicit opt-in to spend from the swap wallet. |
| Swap history          | `id:swap.history.open-close`, `id:swap.history.row-explorer`, `id:swap.history.strip-absent`, `id:swap.pairs.history-populates`, `id:swap.pairs.history-chip-label`                                                                |                                                                         |

## Fund

| Flow                     | Scenarios                                                              | Not on a device because                                  |
| ------------------------ | ---------------------------------------------------------------------- | -------------------------------------------------------- |
| Fund tab and its history | `id:onramp.tab.open`, `id:onramp.tabs.switch`, `id:onramp.region.chip` |                                                          |
| Provider checkout        |                                                                        | A third-party checkout with payment and identity checks. |

## Discover

| Flow                              | Scenarios                                                                       | Not on a device because                                                    |
| --------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Discover tab and age declaration  | `id:discover.tab.load`, `id:discover.age-gate.accept`, `id:discover.tab.reload` |                                                                            |
| Native search by address          | `id:discover.native.search-url`                                                 | Native home only; an Algorand-only build keeps the Discover web app.       |
| Top dApps directory               | `id:discover.native.directory`                                                  | Same, and the rows are served by the backend.                              |
| News list and All Favorites       |                                                                                 | Both list data the backend serves per device, which the suite cannot mint. |
| News article                      | `id:discover.native.news-detail`                                                | Same, and the news is served by the backend.                               |
| Favorites                         | `id:discover.native.favorite-toggle`                                            | Same.                                                                      |
| Open a dApp in the in-app browser | `id:discover.native.open-dapp`                                                  | Same, and the site is a third party's.                                     |

## Staking

| Flow                   | Scenarios                                                                                              | Not on a device because |
| ---------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------- |
| Projects list and help | `id:stake.screen.projects`, `id:stake.help.sheet`                                                      |                         |
| Disclaimer             | `id:stake.disclaimer.scroll-to-accept`, `id:stake.disclaimer.accept`, `id:stake.disclaimer.remembered` |                         |

## Menu

| Flow             | Scenarios                                               | Not on a device because                                                      |
| ---------------- | ------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Menu entries     | `id:accounts.menu.entries`, `id:accounts.menu.settings` |                                                                              |
| Receive          | `id:receive.menu.account-qr`                            |                                                                              |
| Get help         | `id:accounts.menu.help`                                 |                                                                              |
| Gift cards intro | `id:accounts.menu.gift-cards`                           | Buying in Bidali is a third-party checkout with payment and identity checks. |
| Scan a QR code   | `id:device.camera.denied`                               | Past the permission state a device camera cannot be fed a QR image.          |

## Contacts

| Flow                       | Scenarios                                                                           | Not on a device because |
| -------------------------- | ----------------------------------------------------------------------------------- | ----------------------- |
| Contacts list and search   | `id:contacts.list.empty`, `id:contacts.search.match`, `id:contacts.search.no-match` |                         |
| Add a contact              | `id:contacts.create.valid`, `id:contacts.create.abandon`                            |                         |
| View and edit a contact    | `id:contacts.view.open`, `id:contacts.edit.name`                                    |                         |
| Delete a contact           | `id:contacts.delete.cancel`, `id:contacts.delete.confirm`                           |                         |
| Contact QR                 | `id:contacts.qr.from-row`, `id:contacts.qr.from-view`                               |                         |
| Contacts survive a restart | `id:contacts.persist.restart`                                                       |                         |

## Settings

| Flow                                                                                                                                     | Scenarios                                                                                                  | Not on a device because                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Settings sections                                                                                                                        | `id:settings.list.sections`                                                                                |                                                                     |
| Theme                                                                                                                                    | `id:settings.theme.switch`                                                                                 |                                                                     |
| Language                                                                                                                                 | `id:settings.language.switch`                                                                              |                                                                     |
| Currency                                                                                                                                 | `id:settings.currency.search`, `id:settings.currency.select`                                               |                                                                     |
| Crypto totals under the portfolio                                                                                                        | `id:settings.currency.secondary-crypto`                                                                    |                                                                     |
| Advanced Preferences                                                                                                                     | `id:settings.confirmation.choice`, `id:settings.advanced.toggles`, `id:persistence.launch-account.restart` |                                                                     |
| Notifications settings                                                                                                                   | `id:settings.notifications.open`                                                                           |                                                                     |
| Passkey settings                                                                                                                         | `id:settings.passkeys.state`                                                                               |                                                                     |
| WalletConnect sessions list                                                                                                              | `id:settings.walletconnect.empty`                                                                          |                                                                     |
| Developer settings: node networks                                                                                                        | `id:settings.developer.node-networks`                                                                      |                                                                     |
| Developer settings: feature flags                                                                                                        | `id:settings.feature-flags.expand`, `id:settings.feature-flags.override`                                   |                                                                     |
| Rate the app, terms, privacy                                                                                                             | `id:settings.support.rate-sheet`, `id:settings.support.terms`, `id:settings.support.privacy`               |                                                                     |
| Remove all accounts                                                                                                                      | `id:settings.support.remove-all-cancel`, `id:persistence.remove-all.onboarding`                            |                                                                     |
| Debug Tools beyond Feature Flags, Node and Manage Cache; App Integrity; the component gallery; migration and keystore tools; locale tour |                                                                                                            | Developer tooling, not a user flow.                                 |
| Connections settings, vault security, Create Password, passkey unlock                                                                    |                                                                                                            | Browser extension only: their route capabilities are off on mobile. |

## Security and PIN

| Flow                      | Scenarios                                                                                                                                                                                                                                                                                                                                                                     | Not on a device because                                         |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Security settings toggles | `id:settings.security.pin-setup-dismiss`, `id:settings.security.rekey-toggle`, `id:settings.security.asset-freeze-toggle`                                                                                                                                                                                                                                                     |                                                                 |
| Change the PIN            | `id:security.pin.change`                                                                                                                                                                                                                                                                                                                                                      |                                                                 |
| Duress PIN                | `id:security.duress.enable`, `id:security.duress.disable`, `id:security.duress.replace`, `id:security.duress.rejects-regular-pin`, `id:security.duress.mismatch-not-saved`, `id:security.duress.survives-pin-change`, `id:security.duress.regular-pin-no-wipe`, `id:security.duress.wrong-pin-no-wipe`, `id:security.duress.wipe`, `id:security.duress.wipe-persists-restart` |                                                                 |
| Lockout and auto-lock     | `id:security.lockout.no-wipe`, `id:security.autolock.background`                                                                                                                                                                                                                                                                                                              |                                                                 |
| Shake to lock             | `id:security.shake-to-lock.toggle`                                                                                                                                                                                                                                                                                                                                            | Only the switch: no device farm or simulator can drive a shake. |

## Passphrase backup

| Flow                      | Scenarios                                                                                                 | Not on a device because |
| ------------------------- | --------------------------------------------------------------------------------------------------------- | ----------------------- |
| Back up a recovery phrase | `id:backup.passphrase.matches`, `id:backup.verify.next-disabled`, `id:backup.verify.correct-enables-next` |                         |
| Backup banner             | `id:backup.banner.absent-unfunded`, `id:backup.complete.clears-banner`                                    |                         |

## Cloud Backup

| Flow                                | Scenarios                                                                                                               | Not on a device because                                                        |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Intro and choice                    | `id:cloud-backup.entry.intro`, `id:cloud-backup.choice.options`                                                         |                                                                                |
| Passphrase and acknowledgement      | `id:cloud-backup.setup.passphrase-readable`, `id:cloud-backup.setup.proceed-gated`, `id:cloud-backup.setup.acknowledge` |                                                                                |
| Verify quiz                         | `id:cloud-backup.verify.gated`, `id:cloud-backup.verify.correct`, `id:cloud-backup.verify.wrong-word`                   |                                                                                |
| Enable and overview                 | `id:cloud-backup.enable.overview`, `id:cloud-backup.overview.categories`, `id:cloud-backup.overview.persists`           |                                                                                |
| Accounts, contacts and passkeys     | `id:cloud-backup.overview.accounts`, `id:cloud-backup.overview.contacts`, `id:cloud-backup.overview.passkeys`           |                                                                                |
| Turn off                            | `id:cloud-backup.turn-off.local`                                                                                        |                                                                                |
| Turn off listing at-risk accounts   |                                                                                                                         | Needs a funded account whose only backup is the cloud one.                     |
| Restore with the passphrase and key | `id:cloud-backup.restore.passphrase-and-key`                                                                            | The case stops at the account selection: the account is already in the wallet. |
| Restore by scanning a QR code       |                                                                                                                         | A device camera cannot be fed a QR image.                                      |

## Shared accounts

| Flow                               | Scenarios                                                                                                                                                                                                                                                                | Not on a device because                                                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| Create a shared account            | `id:multisig.create.all-own`, `id:multisig.create.continue-needs-two`, `id:multisig.create.one-of-eight`, `id:multisig.create.two-of-three`, `id:multisig.create.two-of-two`                                                                                             |                                                                                                                                         |
| Participants                       | `id:multisig.participant.duplicate`, `id:multisig.participant.edit`, `id:multisig.participant.invalid-address`, `id:multisig.participant.max-sixteen`, `id:multisig.participant.reject-shared`, `id:multisig.participant.reject-watch`, `id:multisig.participant.remove` |                                                                                                                                         |
| Threshold and name                 | `id:multisig.threshold.decrement-min`, `id:multisig.threshold.default`, `id:multisig.threshold.increment-max`, `id:multisig.name.custom`, `id:multisig.name.default`                                                                                                     |                                                                                                                                         |
| Introduction and confirmation      | `id:multisig.intro.backdrop-dismiss`, `id:multisig.intro.every-time`, `id:multisig.confirm.go-back`                                                                                                                                                                      |                                                                                                                                         |
| Import a shared account            | `id:multisig.import.add`, `id:multisig.import.duplicate`, `id:multisig.import.ignore`, `id:multisig.import.invalid-address-ignored`, `id:multisig.import.participants`, `id:multisig.import.screen`                                                                      |                                                                                                                                         |
| Shared account details and removal | `id:multisig.account.detail-m-of-n`, `id:multisig.account.detail-participants`, `id:multisig.account.export`, `id:multisig.account.remove`, `id:multisig.account.select`, `id:multisig.account.unsignable-no-rekey`                                                      |                                                                                                                                         |
| Rekey a shared account             | `id:multisig.rekey.shared-only`                                                                                                                                                                                                                                          |                                                                                                                                         |
| Name a shared-account invitation   |                                                                                                                                                                                                                                                                          | Reached only from an Inbox invitation, which the backend sends when another device creates a shared account with this wallet's account. |

## Rekey

| Flow                        | Scenarios                                                                                              | Not on a device because                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| Rekey sheet                 | `id:rekey.sheet.targets`                                                                               |                                                                         |
| Rekey to a standard account | `id:rekey.standard.select-target`, `id:rekey.standard.underfunded`, `id:rekey.standard.funded-confirm` | The case stops before submitting, which would rekey the funded fixture. |
| Rekey to a Ledger           | `id:rekey.ledger.intro`                                                                                | Past its intro, and its troubleshooting, needs a Ledger device.         |
| Rescan rekeyed accounts     | `id:rekey.rescan.open`, `id:rekey.rescan.select-list`, `id:rekey.rescan.skip`                          |                                                                         |
| Undo a rekey                | `id:rekey.undo.confirm`                                                                                | Undoing would spend the testnet fixture's rekey.                        |

## Quantum

| Flow                       | Scenarios                                                        | Not on a device because |
| -------------------------- | ---------------------------------------------------------------- | ----------------------- |
| Create a quantum account   | `id:quantum.create.passphrase`                                   |                         |
| Import a quantum account   | `id:quantum.import.option`                                       |                         |
| Rekey to a quantum account | `id:rekey.quantum.select-target`, `id:rekey.quantum.underfunded` |                         |

## WalletConnect and dApps

| Flow                                 | Scenarios                                                                                                                              | Not on a device because                                                                                            |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Approve or reject a session          | `id:walletconnect.session.approve`, `id:walletconnect.session.reject`                                                                  |                                                                                                                    |
| Sign requests                        | `id:walletconnect.sign.approve`, `id:walletconnect.sign.reject`, `id:walletconnect.sign.arbitrary-data`, `id:walletconnect.sign.group` |                                                                                                                    |
| Review an EVM transfer               | `id:walletconnect.evm.transfer-review`                                                                                                 |                                                                                                                    |
| ARC-60 and message signing           |                                                                                                                                        | The suite's dApp harness sends only transaction, arbitrary-data, group and EVM transfer requests.                  |
| Site-safety warning and blocked site |                                                                                                                                        | Needs a dApp site the backend's safety check or WalletConnect Verify flags, and the harness's site is not flagged. |
| Approve a website's passkey request  |                                                                                                                                        | Needs a WebAuthn relying party and the OS passkey picker.                                                          |
| Manage sessions                      | `id:walletconnect.sessions.disconnect`, `id:walletconnect.sessions.clear-all`                                                          |                                                                                                                    |
| Connect by scanning a QR code        |                                                                                                                                        | A device camera cannot be fed a QR image.                                                                          |

## Deeplinks

| Flow                        | Scenarios                                                                                                          | Not on a device because |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| Open the app on a link      | `id:deeplinks.unknown-path-home`, `id:deeplinks.invalid-ignored`, `id:deeplinks.locked.resumes-after-unlock`       |                         |
| Add a contact by link       | `id:deeplinks.add-contact.cold`, `id:deeplinks.add-contact.warm`                                                   |                         |
| Add a watch account by link | `id:deeplinks.add-watch-account`                                                                                   |                         |
| Pay by link                 | `id:deeplinks.algo-transfer.cold`, `id:deeplinks.algo-transfer.warm`, `id:deeplinks.algo-transfer.draft-preserved` |                         |
| Account and asset links     | `id:deeplinks.account-detail`, `id:deeplinks.asset-opt-in`                                                         |                         |

## Device and OS

| Flow               | Scenarios                                 | Not on a device because |
| ------------------ | ----------------------------------------- | ----------------------- |
| Biometric unlock   | `id:device.biometrics.unlock`             |                         |
| Capture protection | `id:device.capture-protection.passphrase` |                         |
| Camera permission  | `id:device.camera.denied`                 |                         |
| Offline mode       | `id:device.network.offline-banner`        |                         |

## Persistence

| Flow                                 | Scenarios                                                                                                | Not on a device because |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------- | ----------------------- |
| Settings and names survive a restart | `id:persistence.theme.restart`, `id:persistence.currency.restart`, `id:persistence.account-name.restart` |                         |
| Pinned launch account                | `id:persistence.launch-account.restart`                                                                  |                         |
| Wallet removal survives a restart    | `id:persistence.remove-all.onboarding`                                                                   |                         |

## Ethereum and EVM

Owned by the EVM cases in `tests/ethereum.robot`, `tests/accounts.robot`, `tests/swap.robot` and `tests/walletconnect.robot`; the rows below only point at them.

| Flow                                   | Scenarios                                                                                        | Not on a device because |
| -------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------- |
| Import and send on Ethereum            | `id:ethereum.import.address`, `id:ethereum.send.sepolia`                                         |                         |
| Add Ethereum to an account             | `id:accounts.networks.ethereum-added`                                                            |                         |
| Token approvals                        | `id:accounts.ethereum.token-approvals`                                                           |                         |
| NFTs on Ethereum, Polygon and Arbitrum | `id:accounts.nfts.evm.ethereum`, `id:accounts.nfts.evm.polygon`, `id:accounts.nfts.evm.arbitrum` |                         |
| Watch an account by ENS name           | `id:accounts.watch.ens-name`                                                                     |                         |

## Pera Card

Owned by the cases in `tests/card.robot`; the rows below only point at them.

| Flow                        | Scenarios                                                                                                                                                             | Not on a device because                                        |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Intro from Add Account      | `id:card.intro.from-add-account`                                                                                                                                      |                                                                |
| Sign up                     | `id:card.sign-up.email-step`, `id:card.sign-up.validation`, `id:card.sign-up.country-picker`                                                                          | Identity verification and ordering are a third party's checks. |
| Sign in and forgot password | `id:card.sign-in.form`, `id:card.sign-in.validation`, `id:card.sign-in.forgot-password`, `id:card.forgot-password.validation`                                         |                                                                |
| Dashboard                   | `id:card.dashboard.overview-actions`, `id:card.dashboard.details`, `id:card.dashboard.account-details`, `id:card.dashboard.rewards`, `id:card.dashboard.transactions` |                                                                |
| Add funds and withdraw      | `id:card.add-funds.asset-picker`, `id:card.add-funds.zero-disabled`, `id:card.withdraw.open`                                                                          | Moving funds needs real funds.                                 |
