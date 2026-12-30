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

import type { MigrationConfig } from '../migrator'

import m0000 from './0000_initial.sql?raw'
import m0001 from './0001_add_balance_impacts.sql?raw'
import m0002 from './0002_add_close_amount.sql?raw'
import m0003 from './0003_add_is_frozen.sql?raw'
import m0004 from './0004_add_asset_price_misses.sql?raw'
import m0005 from './0005_add_assets_pera_first_seen_at.sql?raw'
import m0006 from './0006_add_submission_attempts.sql?raw'
import m0007 from './0007_add_asset_sender.sql?raw'
import m0008 from './0008_scope_key_network.sql?raw'
import m0009 from './0009_transaction_identity.sql?raw'
import m0010 from './0010_text_asset_ids.sql?raw'
import m0011 from './0011_transactions_chain_data.sql?raw'
import m0012 from './0012_account_chain_state.sql?raw'
import m0013 from './0013_drop_account_balances.sql?raw'
import m0014 from './0014_holdings_native.sql?raw'
import m0015 from './0015_submission_attempts_nonce.sql?raw'
import m0016 from './0016_submission_attempts_history_entry.sql?raw'
import m0017 from './0017_submission_attempts_max_fee.sql?raw'
import m0018 from './0018_drop_transaction_algorand_columns.sql?raw'
import m0019 from './0019_chain_data_scope_columns.sql?raw'
import m0020 from './0020_collectible_uniqueness_backfill.sql?raw'
import m0021 from './0021_submission_attempts_replacement.sql?raw'
import m0022 from './0022_transaction_batches.sql?raw'
import m0023 from './0023_phishing_list_domains.sql?raw'
import m0024 from './0024_phishing_list_addresses.sql?raw'
import m0025 from './0025_account_added_tokens.sql?raw'
import m0026 from './0026_name_cache.sql?raw'
import m0027 from './0027_name_cache_verified_only.sql?raw'
import m0028 from './0028_asset_prices_usd_change_24h.sql?raw'
import m0029 from './0029_rewalk_algorand_history.sql?raw'
import m0030 from './0030_account_transactions_transaction_index.sql?raw'
import m0031 from './0031_history_text_asset_ids.sql?raw'
import m0032 from './0032_restart_price_miss_count.sql?raw'
import m0033 from './0033_account_chain_state_is_synced.sql?raw'

// Rows cached before the close_amount column heal in place via the chain
// backfill (chain-algorand's history-cache/close-amount-backfill.ts) — no
// cache-wiping migration needed.
export const migrations: MigrationConfig = {
    '0000_initial': m0000,
    '0001_add_balance_impacts': m0001,
    '0002_add_close_amount': m0002,
    // Holdings rows default to unfrozen and heal on the next account sync.
    '0003_add_is_frozen': m0003,
    // Durable "no price returned" markers so the price syncer can defer
    // retries across any portfolio size (replaces a capped in-memory map).
    '0004_add_asset_price_misses': m0004,
    // Nullable on purpose: rows cached before this column stay NULL, which
    // reads as "not newly seen" and keeps them on the long asset TTL.
    '0005_add_assets_pera_first_seen_at': m0005,
    // Submission ledger: one row per broadcast attempt, written
    // before the POST and resolved by confirmation / rejection / reconciler.
    '0006_add_submission_attempts': m0006,
    // A clawback's `asnd`. Rows cached before it stay NULL, which reads as
    // "the sender is the debited account". The syncer only fetches newer
    // transactions, so those rows are only corrected if another wallet account
    // syncs the same transaction for the first time.
    '0007_add_asset_sender': m0007,
    // Rewrites every bare network to its scope key. `NOT LIKE '%/%'` skips rows
    // already rewritten, so a rerun changes nothing.
    '0008_scope_key_network': m0008,
    // SQLite can't change a primary key or drop NOT NULL in place, so both
    // tables are rebuilt by copy. Existing rows default to 'confirmed'.
    '0009_transaction_identity': m0009,
    // Rebuilds the five asset caches so every asset_id is written by a text
    // column: a decimal-mapped id parsed `0x…` as hex. The first-tick force sync
    // refills them; account_balances and account_transactions are kept.
    '0010_text_asset_ids': m0010,
    // Nullable, and not backfilled: the syncer only fetches transactions newer
    // than the newest cached one, so a row cached before this keeps a NULL
    // chain_data until it is re-upserted. 0018 builds it from the old columns.
    '0011_transactions_chain_data': m0011,
    // Created empty; the syncer fills it and 0013 backfills the rest.
    '0012_account_chain_state': m0012,
    // Backfills the Algorand rows by string arithmetic, so no amount passes through a float; a row the dual-write already made wins.
    '0013_drop_account_balances': m0013,
    // The backfill means the first sync after upgrade writes nothing.
    '0014_holdings_native': m0014,
    // Nullable: Algorand rows have no account sequence number and stay NULL.
    '0015_submission_attempts_nonce': m0015,
    // Nullable: Algorand attempts and attempts recorded before it carry no history entry.
    '0016_submission_attempts_history_entry': m0016,
    // Nullable: Algorand attempts and attempts recorded before it carry no max fee.
    '0017_submission_attempts_max_fee': m0017,
    // Rebuilt by copy so chain_data can be NOT NULL. A row without a valid
    // document gets one built from the old columns; one with it keeps it, since every write path wrote both.
    '0018_drop_transaction_algorand_columns': m0018,
    // Copied in SQL before the drops so a pending attempt keeps its validity
    // window; the renames carry primary keys and indexes along.
    '0019_chain_data_scope_columns': m0019,
    // Writes Algorand's uniqueness flag (supply 1, no decimals) into cached
    // collectibles locally, so they don't read as editions until a refetch.
    '0020_collectible_uniqueness_backfill': m0020,
    // Nullable: Algorand attempts and attempts recorded before it carry neither.
    '0021_submission_attempts_replacement': m0021,
    // Created empty; rows only exist once a batch's review is approved.
    '0022_transaction_batches': m0022,
    // Created empty; the site-safety seed fills it from the bundled lists on next launch.
    '0023_phishing_list_domains': m0023,
    // Created empty; the site-safety seed fills it from the bundled lists on next launch.
    '0024_phishing_list_addresses': m0024,
    // Created empty; rows only exist once a user adds a token.
    '0025_account_added_tokens': m0025,
    // Renamed in place, so cached names, the primary key and its index carry over with no refetch.
    '0026_name_cache': m0026,
    // Names cached before the chain check were the backend's word alone; dropping them makes the next lookup verify each. Negatives stay.
    '0027_name_cache_verified_only': m0027,
    // Nullable: prices stored before it carry no 24h move until the next price pass.
    '0028_asset_prices_usd_change_24h': m0028,
    // Older syncs left holes in this history. An untimed link is not listed, so the history is read again from the newest page;
    // the rows stay, because the recipient checks read them.
    '0029_rewalk_algorand_history': m0029,
    // Index only, rows are untouched. Removing an account looks up the links of every cached transaction.
    '0030_account_transactions_transaction_index': m0030,
    // Cached history written before ids were strings gets them as text. Rows that already hold text, or no valid document, are untouched.
    '0031_history_text_asset_ids': m0031,
    // A miss stored beside a price can stand for an unanswered id, not a "no price" answer, and only answers
    // may count towards removing a price. Misses of ids with no price stay.
    '0032_restart_price_miss_count': m0032,
    // Every existing row came from a sync, so it reads as synced.
    '0033_account_chain_state_is_synced': m0033,
}
