# Manual release checklist

What device E2E cannot or should not prove, run by hand against each release candidate. [COVERAGE.md](COVERAGE.md) says
which flows the nightly covers and why a flow has no scenario; the flows below are the ones whose reason is a camera,
a hardware wallet, real funds, a third party's checkout or content the backend serves per device.

**Owner: undecided.** Open decisions: who runs it (QA lead, release manager or a rotation), and whether it runs on
every `vX.Y.Z-rc.N` or only on the rc that is promoted to stable. Each "Runs: undecided" line below is a placeholder
for that decision.

## Ground rules

- Run it on the release candidate build from the `release-builds` pipeline ([RELEASE.md](../docs/RELEASE.md)), the
  production-signed build QA receives. Never on the nightly E2E build: it carries a deeplink that rewrites wallet
  state, and a production build is the one the nightly smoke gate cannot drive.
- The flags named below default off in a production build. An item that names a flag is skipped, with a note on the run,
  when the flag is off for the tester's wallet; it is not a failure.
- Funds: spend only on the flows that quote or settle on mainnet, and stay under the cap on each item. Use a wallet
  the team holds for release checks, never a personal one, and never write a key, phrase or address of it in this
  repo, a ticket or a chat.
- Testnet: Menu > gear icon > Developer Settings > Developer Mode switches the node. The app warns that swap, buy,
  card, staking and inbox are limited on TestNet, so those items below need mainnet.
- Strings in quotes are the English UI strings in `apps/mobile/src/i18n/locales/en.json`. If one no longer matches,
  fix this file in the change that renamed it.

## Mainnet swap

Why manual: swap providers quote on mainnet only, and executing spends real funds.

**Execute a swap and see it in History**

- Do: Swap tab, pick the pay and receive assets, enter an amount, tap "Swap", then "Slide To Confirm" on "Confirm
  Swap". Then open "Swap History".
- Check: toast "Swap Complete" (a cross-chain or delayed payout shows "Cross-chain swap sent" or "Swap sent", then
  History goes "In progress" to "Completed"). The newest History row is this swap, and balances moved by the quoted
  amounts less fees.
- Needs: rc build on mainnet, an Algorand account holding a few ALGO.
- Money: real. Cap at about 0.1 ALGO to USDC, the amount `id:swap.exec.algo-to-usdc` in [swap.robot](tests/swap.robot)
  spends.
- Runs: undecided.

## Ledger

Why manual: past the intro every step needs a physical Ledger device. Needs: a Ledger Nano X, Stax, Flex or Nano
Gen5 with the Algorand app open, Bluetooth on (USB works on Android only).

**Pair and import**

- Do: Import Wallet (or Add Account > Import Account) > "Pair with Ledger", then follow the pairing screens through
  "Looking for Devices" and the account search, select an account and confirm each address on the device in
  "Verify Account Addresses via Ledger".
- Check: each address shown on the device matches the app, the screen reaches "Account Verified", "Add Verified
  Accounts" adds them, and they open as Ledger accounts on Home. The troubleshooting screen "Having Ledger connection issues?"
  opens from the scan screen, and its steps match what the device needs.
- Money: none.
- Runs: undecided.

**Sign with a Ledger account**

- Do: from a Ledger account, send a small amount, approve a WalletConnect request and start a swap, approving each on
  the device. Reject one on the device.
- Check: "Ledger Approval" appears each time and the transaction completes after approval. A rejection shows "Request
  cancelled" and nothing is sent.
- Money: real on mainnet, so use testnet (Developer Mode) for Send and WalletConnect. Swap needs mainnet, so
  stop it at the device prompt and reject it.
- Runs: undecided.

**Rekey to a Ledger**

- Do: account options > "Rekey Account" > "To a Ledger account" > "Rekey to Ledger", pick the Ledger account, review
  "Confirm rekeying" and confirm.
- Check: "Account successfully rekeyed", and the account now asks the Ledger to sign.
- Needs: a throwaway account on testnet with a little ALGO for the fee. Never the funded fixture or a real account.
- Money: a network fee, testnet only.
- Runs: undecided.

## QR codes

Why manual: a device camera cannot be fed a QR image. The scanner is the camera icon in the Home and Menu headers.
Needs: a physical device with camera permission granted, and a second screen or device to show each code.

**Recover from a QR code**

- Do: Import Wallet > "Recover from QR Code", scan a recovery-phrase QR from a throwaway wallet.
- Check: the passphrase screen opens pre-filled and nothing is imported until "Recover" is tapped. A QR that is not a
  recovery code shows "Invalid QR Code" and imports nothing.
- Money: none. Use a wallet created for this check.
- Runs: undecided.

**Cloud Backup restore by QR, then Confirm Backup Key**

- Do: on a device with Cloud Backup on (old), Settings > Cloud Backup > "Sync with other devices" and enter the PIN.
  On a wiped device (new), Import Wallet > "Recover from Cloud Backup" > "Scan QR Code" > "Open Camera" and scan the
  old one's QR. On the old one, "Scan new device" and scan the new one's QR. Type the old one's code on the new one
  ("Enter the code"), then the new one's code on the old one. Tap "Scan the last code" on the new one, scan, enter the
  PIN and pick accounts in "Choose accounts to restore".
- Check: the accounts restore. Settings > Cloud Backup then warns "Confirm you’ve saved your backup key", and
  completing it shows "Backup key confirmed". The passphrase-and-key restore from Welcome on a wiped wallet is
  checked in the same run.
- Also: run it once with the browser extension as the old device: "Sync with other devices" in the popup opens a full
  tab, and "Done" there ends on "All done on this device". Then mix versions with 8.0.2 on one side. 8.0.2 scanning
  the new QR shows "Update Pera to continue". The new build scanning an 8.0.2 sync QR shows "Update Pera on your other
  device" and never asks for a code.
- Needs: `enable_cloud_backup` on, and an 8.0.2 install for the mixed-version pass.
- Money: none.
- Runs: undecided.

**Connect a dApp by QR**

- Do: open a dApp that shows a WalletConnect code, scan it from the camera icon, choose accounts and "Connect".
- Check: the approval view names the dApp, the connection succeeds and the dApp shows the account. A code for a
  different network than the wallet's shows the network-mismatch message instead.
- Money: none, nothing is signed. Sign requests are covered by the WalletConnect cases.
- Runs: undecided.

**Scan an address or payment QR from the header**

- Do: scan an account address QR, then a payment QR.
- Check: the address opens "Scanned Account Address" with its actions. The payment opens Send pre-filled with
  recipient, asset and amount, and nothing is sent without the normal confirm.
- Money: none. Stop at the Send confirm.
- Runs: undecided.

## Pera Card funding

Why manual: add funds and withdraw move real USDC, and sign-up is a third party's identity check. Needs:
`enable_pera_card` on and a card already created for the wallet.

**Add funds and withdraw**

- Do: account switcher > "Pera Card Account" > "Add Funds", deposit USDC, then the same with another asset ("Continue"
  to the swap-and-add review). Then "Withdraw" > "Confirm Withdrawal", wait out the countdown and complete it.
- Check: "Funds added", the card balance rises, and "Withdrawal complete" returns the USDC to the funding account.
  The swap path asks for two approvals in a row. Only one withdrawal can be pending, so finish or cancel one before
  starting the next.
- Money: real USDC on mainnet. Cap at a few USDC and withdraw it back in the same run.
- Runs: undecided.

## Fund provider checkout

Why manual: the checkout is a third party's, with its own payment and identity checks. Needs: mainnet (in
Developer Mode the tab shows "Not available on TestNet"), and the region the backend assigns, which the app can't change.

**Open a provider checkout**

- Do: Fund tab, enter an amount, pick a provider and a "Payment Method", tap "Proceed". For a fiat provider the
  checkout opens in the phone's browser. For crypto to crypto accept "Terms and Conditions" and review "Swap Review".
- Check: the checkout loads with the amount and destination account. The order shows in the History tab with a status.
  An expired quote refreshes and needs "Proceed" again.
- Money: real only if the order is paid. Stop at the provider's payment step, or cap the payment at the provider's
  minimum.
- Runs: undecided.

## Other flows the nightly cannot reach

Each of these needs state the suite cannot create: a second funded wallet, backend-served content or a device state.

**Send to an inbox and claim or reject**

- Do: from a funded account, send an asset to an address that has not opted in. Review "Send to Asset Inbox" and the
  warning sheet ("I Understand"). On the receiving wallet open Messages > Inbox > "Asset Transfer Requests", claim one
  with "Slide To Confirm", reject another, then long-press to select several and use "Claim (N)" and "Reject (N)".
- Check: the summary shows asset, amount, recipient and fees. Claims and rejects complete and leave the list. A
  wallet short of ALGO shows the not-enough-ALGO note and skips those rows.
- Needs: two wallets, the sender funded.
- Money: real fees. Send the smallest amount of a cheap asset.
- Runs: undecided.

**Group transaction**

- Do: open History for an account that has a grouped transaction and tap it. Approve a grouped sign request from a dApp.
- Check: "Transaction Group" lists every transaction of the group, and the sign sheet shows the group detail. The
  grouped sign case in `tests/walletconnect.robot` is tagged `wip`, so this is its only check.
- Money: none beyond a normal signed transaction.
- Runs: undecided.

**Banners and notifications**

- Do: with a banner campaign live, tap the Home strip and dismiss one with "Don't show again". In Messages >
  Notifications tap "Mark all as read".
- Check: the carousel opens, a dismissed banner does not return, and the unread markers clear.
- Needs: a live campaign and unread notifications for the wallet, both served by the backend.
- Money: none.
- Runs: undecided.

**Shared account invitation**

- Do: from another wallet, create a shared account that includes this wallet's account. Open Messages > Inbox >
  "Shared Account Invitation", add it and name it in "Name your shared account".
- Check: the account appears in Home under the chosen name.
- Needs: a second device.
- Money: none.
- Runs: undecided.

**Algorand Secure Backup import**

- Do: Import Wallet > "Recover from Algorand Secure Backup", pick a backup file made by another Pera install and enter
  its key.
- Check: the accounts list matches the source and the import completes.
- Needs: a backup file and its key from a throwaway wallet.
- Money: none.
- Runs: undecided.

**Collectible media**

- Do: open an NFT that has an image or a video and tap it.
- Check: the full-screen viewer opens, swipes between media and closes.
- Needs: an account holding such an NFT. The testnet fixture's has no media.
- Money: none.
- Runs: undecided.

**Upgrade from Pera 6**

- Do: install the previous Pera 6 release with accounts in it, install the rc over it and open the app.
- Check: the migration splash finishes and every account and balance is there. Settings > "Import wallets from the
  previous version" is shown only while an import step is still owed, so it is absent after a complete import.
- Needs: a real device with Pera 6 data, and an rc signed so it installs over that release. The E2E build cannot
  plant the data on iOS, and the migration is behind `pera_7_migration`, so skip with a note when that flag is off.
- Money: none.
- Runs: undecided.

**Gift cards**

- Do: Menu > "Buy Gift Card", go through account selection to Bidali's widget.
- Check: the widget loads for the chosen account. Stop before paying.
- Needs: `enable_gift_cards` on.
- Money: real if paid, so don't.
- Runs: undecided.

**Discover news list and All Favorites**

- Do: on the Discover tab open the News list and then All Favorites.
- Check: both lists load content, and a favorite added in All Favorites is still there after a restart.
- Needs: the native Discover home (sections "Explore dApps", "News" and Favorites), not the Discover web app that an
  Algorand-only build shows. The lists are served per device by the backend.
- Money: none.
- Runs: undecided.

**Card sign-up**

- Do: from Add Account open Pera Card and start sign-up. Stop at identity verification.
- Check: the form accepts a real email and country and reaches the verification step.
- Needs: `enable_pera_card` on.
- Money: none if stopped before ordering.
- Runs: undecided.

**Send on Base, Arbitrum and Polygon**

- Do: with a small balance on each chain, send the smallest amount of the native coin to a second wallet of the
  team's.
- Check: the review shows network, fee and Total, and the send confirms on the right chain.
- Money: real on each chain. Cap at the smallest sendable amount.
- Runs: undecided.

**Hide tokens, stealth mode and shake to lock**

- Do: on an account that holds a token, hide it from "Hide Tokens". From the Home header menu use "Enter Stealth
  Mode". Turn on "Shake to Lock" and shake the phone.
- Check: the hidden token leaves the list and can be shown again, balances blur in stealth mode and return on exit,
  and the shake locks the wallet.
- Needs: a funded account, and a physical phone for the shake.
- Money: none.
- Runs: undecided.

**Pera Web import and Cloud Backup at-risk list**

- Do: import a backup made in Pera Web. In Cloud Backup, turn off the listing of at-risk accounts.
- Check: the import brings the same accounts. The at-risk warning disappears for an account whose only backup is the
  cloud one.
- Needs: a Pera Web backup and its session, and a funded account backed up only to the cloud.
- Money: none.
- Runs: undecided.
