use anchor_lang::prelude::*;

use crate::constants::*;
use crate::error::BeaglyError;

/// Game parameters an admin may change. Bounds are checked in `ConfigParams::validate`.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub struct ConfigParams {
    /// Quick house edge `h` in basis points (300 = 3%).
    pub house_edge_bps: u16,
    /// Max house liability of one Quick prediction, in bps of the free vault (100 = 1%).
    pub max_liability_bps: u16,
    /// Most a player may stake in Quick per UTC day, in token base units.
    pub quick_daily_limit: u64,
    /// Seconds after a Quick prediction before `quick_claim_timeout` is allowed.
    pub quick_reveal_timeout_secs: i64,
    /// Seconds a Quick deal stays open for predictions after it is requested. A card not
    /// predicted by then is skipped for good (it stays used and never moves money).
    pub quick_deal_ttl_secs: i64,
}

impl ConfigParams {
    pub fn validate(&self) -> Result<()> {
        require!(
            self.house_edge_bps <= MAX_HOUSE_EDGE_BPS,
            BeaglyError::InvalidParams
        );
        require!(
            self.max_liability_bps > 0 && self.max_liability_bps <= MAX_LIABILITY_BPS,
            BeaglyError::InvalidParams
        );
        require!(self.quick_daily_limit > 0, BeaglyError::InvalidParams);
        require!(
            (MIN_REVEAL_TIMEOUT_SECS..=MAX_REVEAL_TIMEOUT_SECS)
                .contains(&self.quick_reveal_timeout_secs),
            BeaglyError::InvalidParams
        );
        require!(
            (MIN_DEAL_TTL_SECS..=MAX_DEAL_TTL_SECS).contains(&self.quick_deal_ttl_secs),
            BeaglyError::InvalidParams
        );
        Ok(())
    }
}

/// Global settings. PDA `["config"]`. Also the token authority of the pool and house token
/// accounts.
#[account]
#[derive(InitSpace)]
pub struct Config {
    /// Layout version, `Config::VERSION` at init. Bumped when a later program version starts
    /// using bytes of `_reserved` (see contract/CLAUDE.md "Upgrades").
    pub version: u8,
    /// Edits the admin list, the relayer and withdraws house profit. Set to the program's
    /// upgrade authority at `init_config`.
    pub authority: Pubkey,
    /// Backend sponsor key: pays fees and rent, co-signs private room joins.
    pub relayer: Pubkey,
    /// The tUSDC mint every balance is denominated in.
    pub mint: Pubkey,
    /// Token account holding every player's deposited balance (internal ledger in `PlayerAccount`).
    pub pool_token: Pubkey,
    /// Token account of the Quick house vault (also receives Battle Royale fees).
    pub house_token: Pubkey,
    pub admins: [Pubkey; MAX_ADMINS],
    pub admin_count: u8,
    pub params: ConfigParams,
    /// Bit set of `PAUSE_*` flags.
    pub paused: u8,
    pub bump: u8,
    pub pool_token_bump: u8,
    pub house_token_bump: u8,
    /// Zero bytes kept for fields added by later program versions without a realloc.
    pub _reserved: [u8; Config::RESERVED],
}

impl Config {
    pub const VERSION: u8 = 1;
    /// Singleton holding most protocol settings, so the most likely to grow; rent is paid once.
    pub const RESERVED: usize = 128;

    pub fn is_admin(&self, key: &Pubkey) -> bool {
        *key == self.authority
            || self.admins[..self.admin_count as usize]
                .iter()
                .any(|a| a == key)
    }

    pub fn require_not_paused(&self, flag: u8) -> Result<()> {
        require!(self.paused & flag == 0, BeaglyError::Paused);
        Ok(())
    }
}

/// Quick house vault bookkeeping. PDA `["house"]`. Tokens live in `Config::house_token`.
#[account]
#[derive(InitSpace)]
pub struct HouseVault {
    /// Layout version, `HouseVault::VERSION` at init.
    pub version: u8,
    /// Sum of the house's possible payouts (profit part) on predictions not yet settled.
    pub reserved_liability: u64,
    /// Tokens admins put in through `fund_house`.
    pub total_funded: u64,
    /// Tokens the authority took out through `withdraw_house`.
    pub total_withdrawn: u64,
    /// Stakes the house kept on wrong Quick predictions.
    pub total_won: u64,
    /// Profit the house paid on right Quick predictions (and timeouts).
    pub total_paid: u64,
    /// Battle Royale fees and rounding remainders received.
    pub total_fees: u64,
    pub predictions: u64,
    pub player_wins: u64,
    pub player_losses: u64,
    pub timeouts: u64,
    pub bump: u8,
    /// Zero bytes kept for fields added by later program versions without a realloc.
    pub _reserved: [u8; HouseVault::RESERVED],
}

impl HouseVault {
    pub const VERSION: u8 = 1;
    /// Singleton; room for 16 more u64 counters (e.g. per-mode statistics).
    pub const RESERVED: usize = 128;
}
