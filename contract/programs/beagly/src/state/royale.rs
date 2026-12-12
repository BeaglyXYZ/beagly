use anchor_lang::prelude::*;

use crate::constants::*;
use crate::error::BeaglyError;

pub const MAX_ROOM_PLAYERS: usize = 16;
pub const MAX_ENTRY_OPTIONS: usize = 4;
pub const MAX_ROUNDS: u8 = 32;

/// Admin-set rules every Battle Royale room copies at creation. PDA `["royale_settings"]`.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub struct RoyaleParams {
    /// Seconds players have to commit a sealed pick after a card is drawn.
    pub pick_time_secs: i64,
    /// Seconds after the pick deadline to reveal picks.
    pub reveal_time_secs: i64,
    pub rounds_max: u8,
    /// Entry amounts a room may use (token base units); unused slots are 0.
    pub allowed_entries: [u64; MAX_ENTRY_OPTIONS],
    /// 2..=16.
    pub max_players: u8,
    /// Protocol fee `f` on the pot, in bps; paid to the house vault when a room finishes.
    pub fee_bps: u16,
    /// Registration window: a room's start time is between now + min_lead and now + max_lead.
    pub min_lead_secs: i64,
    pub max_lead_secs: i64,
    /// A room that makes no progress for this long after its last step may be cancelled.
    pub stuck_timeout_secs: i64,
}

impl RoyaleParams {
    pub fn validate(&self) -> Result<()> {
        require!(
            (5..=600).contains(&self.pick_time_secs) && (5..=600).contains(&self.reveal_time_secs),
            BeaglyError::InvalidParams
        );
        require!(
            (1..=MAX_ROUNDS).contains(&self.rounds_max),
            BeaglyError::InvalidParams
        );
        require!(
            (2..=MAX_ROOM_PLAYERS as u8).contains(&self.max_players),
            BeaglyError::InvalidParams
        );
        require!(self.fee_bps <= MAX_FEE_BPS, BeaglyError::InvalidParams);
        require!(
            self.allowed_entries.iter().any(|e| *e > 0),
            BeaglyError::InvalidParams
        );
        require!(
            self.min_lead_secs >= 0 && self.max_lead_secs >= self.min_lead_secs,
            BeaglyError::InvalidParams
        );
        let round = self.pick_time_secs + self.reveal_time_secs;
        require!(
            self.stuck_timeout_secs >= round + 60,
            BeaglyError::InvalidParams
        );
        Ok(())
    }

    pub fn entry_allowed(&self, entry: u64) -> bool {
        entry > 0 && self.allowed_entries.contains(&entry)
    }
}

#[account]
#[derive(InitSpace)]
pub struct RoyaleSettings {
    /// Layout version, `RoyaleSettings::VERSION` when created.
    pub version: u8,
    pub params: RoyaleParams,
    pub bump: u8,
    /// Zero bytes kept for fields added by later program versions without a realloc.
    pub _reserved: [u8; RoyaleSettings::RESERVED],
}

impl RoyaleSettings {
    pub const VERSION: u8 = 1;
    /// Singleton of room rules, the part of Battle Royale most likely to gain options.
    pub const RESERVED: usize = 128;
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub enum RoomStatus {
    /// Registration open until `start_ts`.
    Open,
    /// Waiting for the seed slot of the next round's card.
    AwaitingDraw,
    /// Card drawn; players commit, then reveal their picks.
    Picking,
    /// Survivors share the pot; each player claims.
    Finished,
    /// Every entry is refunded on claim.
    Cancelled,
}

/// One Battle Royale room. PDA `["room", room_id u64 LE]`. Players are identified by their
/// `PlayerAccount` address; bit i of every mask is player i.
#[account]
#[derive(InitSpace)]
pub struct Room {
    /// Layout version, `Room::VERSION` at creation. Rooms last one game and are closed after
    /// the claims, so there is no reserved space: a new layout is a new version.
    pub version: u8,
    pub room_id: u64,
    pub creator: Pubkey,
    /// Private rooms need the relayer's co-signature to join (it checks the room code).
    pub private: bool,
    pub card_set: Pubkey,
    pub entry: u64,
    pub fee_bps: u16,
    pub max_players: u8,
    pub rounds_max: u8,
    pub pick_time_secs: i64,
    pub reveal_time_secs: i64,
    pub stuck_timeout_secs: i64,
    pub start_ts: i64,
    pub status: RoomStatus,
    pub players: [Pubkey; MAX_ROOM_PLAYERS],
    pub player_count: u8,
    pub alive: u16,
    /// Rounds settled so far (void rounds included).
    pub round: u8,
    /// Card-set draw id of the current round; also the `round_id` in pick commitments.
    pub draw_id: u64,
    pub seed_slot: u64,
    /// Leaf index of the current round's card.
    pub card: u32,
    pub pick_deadline: i64,
    pub reveal_deadline: i64,
    /// sha256 commitment per player (hash scheme `picks`), current round.
    pub commits: [[u8; 32]; MAX_ROOM_PLAYERS],
    pub committed: u16,
    pub revealed: u16,
    /// Bit set = revealed pick is RUG.
    pub picks: u16,
    /// Sum of entries.
    pub pot: u64,
    /// Fee taken from the pot when the room finishes.
    pub fee: u64,
    /// What each survivor receives.
    pub share: u64,
    pub claimed: u16,
    /// After this time a started room counts as stuck and may be cancelled.
    pub deadline: i64,
    pub rent_payer: Pubkey,
    pub bump: u8,
}

impl Room {
    pub const VERSION: u8 = 1;

    pub fn all_players(&self) -> u16 {
        mask_of(self.player_count)
    }

    pub fn index_of(&self, player_account: &Pubkey) -> Option<usize> {
        self.players[..self.player_count as usize]
            .iter()
            .position(|p| p == player_account)
    }
}

pub fn mask_of(n: u8) -> u16 {
    if n as usize >= MAX_ROOM_PLAYERS {
        u16::MAX
    } else {
        (1u16 << n) - 1
    }
}

/// Splits the pot: fee `f` first, then equal shares; the rounding remainder goes with the fee.
/// Returns (share per survivor, fee + remainder).
pub fn royale_split(pot: u64, fee_bps: u16, survivors: u32) -> Result<(u64, u64)> {
    require!(survivors > 0, BeaglyError::MathOverflow);
    let fee = ((pot as u128) * (fee_bps as u128) / (BPS as u128)) as u64;
    let net = pot.checked_sub(fee).ok_or(BeaglyError::MathOverflow)?;
    let share = net / survivors as u64;
    let to_house = pot
        .checked_sub(share * survivors as u64)
        .ok_or(BeaglyError::MathOverflow)?;
    Ok((share, to_house))
}
