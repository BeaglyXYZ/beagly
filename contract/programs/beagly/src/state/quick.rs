use anchor_lang::prelude::*;

use crate::constants::*;
use crate::error::BeaglyError;

/// Most cards in one Quick deal. The app deals 1..=MAX_DEAL_SIZE at a time as the player scrolls,
/// so few cards are burned when a player stops.
pub const MAX_DEAL_SIZE: usize = 5;
/// SlotHashes keeps the last 512 slots; a deal whose seed slot is older can never be drawn.
pub const SLOT_HASHES_WINDOW: u64 = 512;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub enum DealStatus {
    /// Requested; waiting for the seed slot's hash.
    AwaitingDraw,
    /// Cards drawn and marked used in the set.
    Dealt,
}

/// Up to `MAX_DEAL_SIZE` Quick cards dealt to one player. PDA
/// `["quick_deal", player_account, seq u64 LE]`.
#[account]
#[derive(InitSpace)]
pub struct QuickDeal {
    /// Layout version, `QuickDeal::VERSION` at creation. Deals live minutes to hours and are
    /// closed after use, so there is no reserved space: a new layout is a new version.
    pub version: u8,
    pub player_account: Pubkey,
    pub card_set: Pubkey,
    pub seq: u64,
    /// Card-set draw id mixed into the seed.
    pub draw_id: u64,
    /// The set's fixed stake when the deal was requested; every prediction on it stakes this.
    pub stake: u64,
    /// The draw uses the hash of the first produced slot >= this one.
    pub seed_slot: u64,
    /// Predictions are accepted until this unix time; unpredicted cards are skipped afterwards.
    pub expires_at: i64,
    pub status: DealStatus,
    /// Cards in this deal (1..=MAX_DEAL_SIZE); only `cards[..count]` are valid.
    pub count: u8,
    /// Leaf indices in the card set.
    pub cards: [u32; MAX_DEAL_SIZE],
    /// Predicted side per card (0 = RUN, 1 = RUG), valid where `predicted_mask` is set.
    pub sides: [u8; MAX_DEAL_SIZE],
    /// Gross amount credited if the prediction is right (stake included).
    pub payouts: [u64; MAX_DEAL_SIZE],
    pub predicted_at: [i64; MAX_DEAL_SIZE],
    pub predicted_mask: u8,
    pub settled_mask: u8,
    pub rent_payer: Pubkey,
    pub bump: u8,
}

impl QuickDeal {
    pub const VERSION: u8 = 1;

    pub fn has_pending(&self) -> bool {
        self.predicted_mask & !self.settled_mask != 0
    }
}

/// Gross payout for a right prediction: `stake × (1 − h) / p_side`, rounded down.
/// `p_side` is the share of the predicted side in the set, in bps.
pub fn quick_payout(stake: u64, side: u8, p_rug_bps: u16, house_edge_bps: u16) -> Result<u64> {
    let p_side = if side == SIDE_RUG {
        p_rug_bps as u128
    } else {
        (BPS as u128)
            .checked_sub(p_rug_bps as u128)
            .ok_or(BeaglyError::MathOverflow)?
    };
    require!(p_side > 0, BeaglyError::InvalidCardSet);
    let num = (stake as u128)
        .checked_mul((BPS as u128) - house_edge_bps as u128)
        .ok_or(BeaglyError::MathOverflow)?;
    u64::try_from(num / p_side).map_err(|_| error!(BeaglyError::MathOverflow))
}
