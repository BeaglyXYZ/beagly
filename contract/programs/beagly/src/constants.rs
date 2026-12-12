use anchor_lang::prelude::*;

// PDA seeds.
#[constant]
pub const CONFIG_SEED: &[u8] = b"config";
#[constant]
pub const POOL_TOKEN_SEED: &[u8] = b"pool_token";
#[constant]
pub const HOUSE_SEED: &[u8] = b"house";
#[constant]
pub const HOUSE_TOKEN_SEED: &[u8] = b"house_token";
#[constant]
pub const CARD_SET_SEED: &[u8] = b"card_set";
#[constant]
pub const PLAYER_SEED: &[u8] = b"player";
#[constant]
pub const QUICK_DEAL_SEED: &[u8] = b"quick_deal";
#[constant]
pub const ROYALE_SETTINGS_SEED: &[u8] = b"royale_settings";
#[constant]
pub const ROOM_SEED: &[u8] = b"room";

/// Room ids are split in two halves so a player cannot take the id of a room the backend will
/// schedule (the Room PDA is seeded by its id): `schedule_room` takes ids below this value,
/// `create_private_room` takes ids at or above it.
/// Not `#[constant]` on purpose: Codama reads IDL constants through a JS number and would emit
/// 2^63 rounded; `@beagly/client` exports the exact value (`src/royale.ts`).
pub const PRIVATE_ROOM_ID_MIN: u64 = 1 << 63;

/// Basis-point denominator (100% = 10_000).
pub const BPS: u64 = 10_000;
/// Admin wallets besides the authority.
pub const MAX_ADMINS: usize = 8;

/// Pause bits in `Config::paused`, one per mode.
#[constant]
pub const PAUSE_PRACTICE: u8 = 1 << 0;
#[constant]
pub const PAUSE_QUICK: u8 = 1 << 1;
#[constant]
pub const PAUSE_ROYALE: u8 = 1 << 2;
pub const PAUSE_ALL: u8 = PAUSE_PRACTICE | PAUSE_QUICK | PAUSE_ROYALE;

/// Outcome / prediction side, same encoding as `Outcome` in packages/shared/src/hash.ts.
#[constant]
pub const SIDE_RUN: u8 = 0;
#[constant]
pub const SIDE_RUG: u8 = 1;

// Parameter bounds.
pub const MAX_HOUSE_EDGE_BPS: u16 = 2_000;
pub const MAX_LIABILITY_BPS: u16 = 1_000;
pub const MAX_FEE_BPS: u16 = 1_000;
pub const MIN_REVEAL_TIMEOUT_SECS: i64 = 10;
pub const MAX_REVEAL_TIMEOUT_SECS: i64 = 7 * 24 * 3600;
/// Bounds of `ConfigParams::quick_deal_ttl_secs`.
pub const MIN_DEAL_TTL_SECS: i64 = 60;
pub const MAX_DEAL_TTL_SECS: i64 = 24 * 3600;
/// Longest a session key may live.
pub const MAX_SESSION_SECS: i64 = 7 * 24 * 3600;

/// The SlotHashes sysvar (read by address; too large to deserialize).
pub const SLOT_HASHES_ID: Pubkey = pubkey!("SysvarS1otHashes111111111111111111111111111");
