use anchor_lang::prelude::*;

use crate::error::BeaglyError;

/// A player's internal balance and session key. PDA `["player", owner]`.
/// Tokens sit in `Config::pool_token`; predictions only move numbers here.
#[account]
#[derive(InitSpace)]
pub struct PlayerAccount {
    /// Layout version, `PlayerAccount::VERSION` when created by the first deposit.
    pub version: u8,
    /// Main wallet. The only key that can withdraw, change the session or close the account.
    pub owner: Pubkey,
    pub balance: u64,
    /// Temporary browser key that may only place predictions (Quick and Battle Royale) from
    /// `balance`, within `session_limit` and before `session_expiry`.
    pub session_key: Pubkey,
    pub session_expiry: i64,
    pub session_limit: u64,
    pub session_spent: u64,
    /// UTC day (unix_timestamp / 86400) that `quick_day_staked` counts.
    pub quick_day: i64,
    pub quick_day_staked: u64,
    /// Sequence number of the next Quick deal (part of the deal PDA seeds).
    pub deal_seq: u64,
    /// Quick deals not yet closed.
    pub open_deals: u32,
    /// Battle Royale rooms joined and not yet claimed.
    pub open_rooms: u32,
    /// Who paid this account's rent; receives it back on close.
    pub rent_payer: Pubkey,
    pub bump: u8,
    /// Zero bytes kept for fields added by later program versions without a realloc.
    pub _reserved: [u8; PlayerAccount::RESERVED],
}

impl PlayerAccount {
    pub const VERSION: u8 = 1;
    /// One per player and the relayer pays the rent, so smaller than the singletons: 64 bytes
    /// fit two more keys or eight u64 counters (e.g. Battle Royale stats, a second session).
    pub const RESERVED: usize = 64;

    /// The owner, or the session key before its expiry.
    pub fn check_signer(&self, signer: &Pubkey, now: i64) -> Result<()> {
        if *signer == self.owner {
            return Ok(());
        }
        require!(
            self.session_key != Pubkey::default() && *signer == self.session_key,
            BeaglyError::Unauthorized
        );
        require!(now < self.session_expiry, BeaglyError::SessionExpired);
        Ok(())
    }

    /// Checks that `signer` may place a prediction of `amount` for this player and books it
    /// against the session limit when the session key signs.
    pub fn authorize_prediction(&mut self, signer: &Pubkey, amount: u64, now: i64) -> Result<()> {
        if *signer == self.owner {
            return Ok(());
        }
        require!(
            self.session_key != Pubkey::default() && *signer == self.session_key,
            BeaglyError::Unauthorized
        );
        require!(now < self.session_expiry, BeaglyError::SessionExpired);
        let spent = self
            .session_spent
            .checked_add(amount)
            .ok_or(BeaglyError::MathOverflow)?;
        require!(
            spent <= self.session_limit,
            BeaglyError::SessionLimitExceeded
        );
        self.session_spent = spent;
        Ok(())
    }

    pub fn debit(&mut self, amount: u64) -> Result<()> {
        self.balance = self
            .balance
            .checked_sub(amount)
            .ok_or(BeaglyError::InsufficientBalance)?;
        Ok(())
    }

    pub fn credit(&mut self, amount: u64) -> Result<()> {
        self.balance = self
            .balance
            .checked_add(amount)
            .ok_or(BeaglyError::MathOverflow)?;
        Ok(())
    }
}
