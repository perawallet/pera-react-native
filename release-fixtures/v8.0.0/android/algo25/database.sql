PRAGMA foreign_keys=OFF;
BEGIN TRANSACTION;
CREATE TABLE __drizzle_migrations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tag TEXT NOT NULL UNIQUE,
            created_at INTEGER NOT NULL
        );
INSERT INTO "__drizzle_migrations" VALUES(1,'0000_initial',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(2,'0001_add_balance_impacts',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(3,'0002_add_close_amount',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(4,'0003_add_is_frozen',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(5,'0004_add_asset_price_misses',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(6,'0005_add_assets_pera_first_seen_at',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(7,'0006_add_submission_attempts',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(8,'0007_add_asset_sender',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(9,'0008_scope_key_network',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(10,'0009_transaction_identity',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(11,'0010_text_asset_ids',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(12,'0011_transactions_chain_data',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(13,'0012_account_chain_state',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(14,'0013_drop_account_balances',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(15,'0014_holdings_native',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(16,'0015_submission_attempts_nonce',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(17,'0016_submission_attempts_history_entry',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(18,'0017_submission_attempts_max_fee',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(19,'0018_drop_transaction_algorand_columns',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(20,'0019_chain_data_scope_columns',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(21,'0020_collectible_uniqueness_backfill',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(22,'0021_submission_attempts_replacement',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(23,'0022_transaction_batches',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(24,'0023_phishing_list_domains',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(25,'0024_phishing_list_addresses',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(26,'0025_account_added_tokens',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(27,'0026_name_cache',1795792532000);
INSERT INTO "__drizzle_migrations" VALUES(28,'0027_name_cache_verified_only',1795792532000);
CREATE TABLE "name_cache" (
	`address` text NOT NULL,
	"scope" text NOT NULL,
	`name` text,
	`image` text,
	`source` text,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`address`, "scope")
);
CREATE TABLE `submission_attempts` (
	`id` text PRIMARY KEY NOT NULL,
	"scope" text NOT NULL,
	`tx_ids_json` text NOT NULL,
	`intent_key_json` text,
	`flow` text NOT NULL,
	`sender` text,
	`status` text NOT NULL,
	`created_at` integer NOT NULL,
	`resolved_at` integer
, `nonce` integer, `history_entry_json` text, `max_fee` text, `chain_data` text, `raw_transaction` text, `replaces_attempt_id` text);
CREATE TABLE "account_transactions" (
	`account_address` text NOT NULL,
	`transaction_id` text NOT NULL,
	"scope" text NOT NULL,
	`asset_id` text,
	`round_time` integer,
	PRIMARY KEY(`account_address`, `transaction_id`, "scope")
);
CREATE TABLE `account_asset_holdings` (
	`account_address` text NOT NULL,
	`asset_id` text NOT NULL,
	"scope" text NOT NULL,
	`amount` text DEFAULT '0' NOT NULL,
	`updated_at` integer NOT NULL, `native` text,
	PRIMARY KEY(`account_address`, `asset_id`, "scope")
);
CREATE TABLE `assets_node` (
	`asset_id` text NOT NULL,
	"scope" text NOT NULL,
	`decimals` integer DEFAULT 0 NOT NULL,
	`total_supply` text DEFAULT '0' NOT NULL,
	`name` text,
	`unit_name` text,
	`url` text,
	`metadata` text,
	`updated_at` integer NOT NULL, `chain_data` text,
	PRIMARY KEY(`asset_id`, "scope")
);
INSERT INTO "assets_node" VALUES('0','algorand/mainnet',6,'10000000000000000','Algo','ALGO',NULL,NULL,1795792532000,'{"family":"algorand","creatorAddress":""}');
INSERT INTO "assets_node" VALUES('0','algorand/testnet',6,'10000000000000000','Algo','ALGO',NULL,NULL,1795792532000,'{"family":"algorand","creatorAddress":""}');
INSERT INTO "assets_node" VALUES('0','algorand/betanet',6,'10000000000000000','Algo','ALGO',NULL,NULL,1795792532000,'{"family":"algorand","creatorAddress":""}');
INSERT INTO "assets_node" VALUES('0','algorand/custom',6,'10000000000000000','Algo','ALGO',NULL,NULL,1795792532000,'{"family":"algorand","creatorAddress":""}');
CREATE TABLE `assets_pera` (
	`asset_id` text NOT NULL,
	"scope" text NOT NULL,
	`verification_tier` text DEFAULT 'unverified' NOT NULL,
	`is_deleted` integer DEFAULT false NOT NULL,
	`is_favorited` integer DEFAULT false NOT NULL,
	`asset_type` text,
	`pera_metadata_json` text,
	`updated_at` integer NOT NULL,
	`first_seen_at` integer,
	PRIMARY KEY(`asset_id`, "scope")
);
INSERT INTO "assets_pera" VALUES('0','algorand/mainnet','verified',0,0,'algo','{"isDeleted":false,"verificationTier":"verified","isFavorited":false,"isPriceAlertEnabled":false,"type":"algo"}',1795792532000,1795792532000);
INSERT INTO "assets_pera" VALUES('0','algorand/testnet','verified',0,0,'algo','{"isDeleted":false,"verificationTier":"verified","isFavorited":false,"isPriceAlertEnabled":false,"type":"algo"}',1795792532000,1795792532000);
INSERT INTO "assets_pera" VALUES('0','algorand/betanet','verified',0,0,'algo','{"isDeleted":false,"verificationTier":"verified","isFavorited":false,"isPriceAlertEnabled":false,"type":"algo"}',1795792532000,1795792532000);
INSERT INTO "assets_pera" VALUES('0','algorand/custom','verified',0,0,'algo','{"isDeleted":false,"verificationTier":"verified","isFavorited":false,"isPriceAlertEnabled":false,"type":"algo"}',1795792532000,1795792532000);
CREATE TABLE `asset_prices` (
	`asset_id` text NOT NULL,
	"scope" text NOT NULL,
	`usd_price` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`asset_id`, "scope")
);
CREATE TABLE `asset_price_misses` (
	`asset_id` text NOT NULL,
	"scope" text NOT NULL,
	`attempted_at` integer NOT NULL,
	PRIMARY KEY(`asset_id`, "scope")
);
CREATE TABLE `account_chain_state` (
	`account_address` text NOT NULL,
	"scope" text NOT NULL,
	`native_balance` text NOT NULL,
	`chain_data` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`account_address`, "scope")
);
CREATE TABLE "transactions" (
	`id` text NOT NULL,
	"scope" text NOT NULL,
	`tx_type` text NOT NULL,
	`sender` text NOT NULL,
	`asset_sender` text,
	`receiver` text,
	`status` text DEFAULT 'confirmed' NOT NULL,
	`fee` text NOT NULL,
	`amount` text,
	`asset_json` text,
	`interpreted_meaning_json` text,
	`balance_impacts_json` text,
	`chain_data` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY("scope", `id`)
);
CREATE TABLE `review_approvals` (`id` text PRIMARY KEY NOT NULL, `scope` text NOT NULL, `transactions_json` text NOT NULL, `created_at` integer NOT NULL);
CREATE TABLE `transaction_batches` (`id` text PRIMARY KEY NOT NULL, `batch_id` text NOT NULL, `scope` text NOT NULL, `sender` text NOT NULL, `approval_token` text NOT NULL, `payload_json` text NOT NULL, `tx_ids_json` text NOT NULL, `signed_raw` text, `position` integer NOT NULL, `outcome` text NOT NULL, `created_at` integer NOT NULL, `updated_at` integer NOT NULL);
CREATE TABLE `phishing_list_domains` (
	`source` text NOT NULL,
	`generation` integer NOT NULL,
	`kind` text NOT NULL,
	`domain` text NOT NULL,
	PRIMARY KEY(`source`, `generation`, `kind`, `domain`)
);
CREATE TABLE `phishing_list_addresses` (
	`source` text NOT NULL,
	`generation` integer NOT NULL,
	`address` text NOT NULL,
	PRIMARY KEY(`source`, `generation`, `address`)
);
CREATE TABLE `account_added_tokens` (
	`account_address` text NOT NULL,
	`scope` text NOT NULL,
	`asset_id` text NOT NULL,
	`added_at` integer NOT NULL,
	PRIMARY KEY(`account_address`, `scope`, `asset_id`)
);
DELETE FROM sqlite_sequence;
INSERT INTO sqlite_sequence VALUES('__drizzle_migrations',28);
CREATE INDEX `submission_attempts_open_idx` ON `submission_attempts` ("scope", `status`);
CREATE INDEX `submission_attempts_retention_idx` ON `submission_attempts` (`status`, `resolved_at`);
CREATE INDEX `transactions_scope_idx` ON `transactions` (`scope`);
CREATE UNIQUE INDEX `transaction_batches_sender_batch_idx` ON `transaction_batches` (`sender`, `batch_id`);
CREATE INDEX `transaction_batches_outcome_idx` ON `transaction_batches` (`outcome`);
CREATE INDEX `phishing_list_domains_domain_idx` ON `phishing_list_domains` (`domain`);
CREATE INDEX `phishing_list_addresses_address_idx` ON `phishing_list_addresses` (`address`);
COMMIT;
