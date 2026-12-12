use anchor_lang::prelude::*;

pub const MAX_CARDS: usize = 10;
pub const MAX_LEAVES: u32 = 4096;
pub const BITMAP_BYTES: usize = (MAX_LEAVES / 8) as usize; // 512
pub const MAX_DEPTH: u8 = 12;
pub const MAX_FEE_BPS: u16 = 1_000;
pub const SEED_SLOT_DELAY: u64 = 2;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum ProgramStatus {
    Active,
    Paused,
}

#[account]
#[derive(InitSpace)]
pub struct GlobalConfig {
    pub admin: Pubkey,
    pub round_authority: Pubkey,
    pub treasury: Pubkey,
    pub fee_bps: u16,
    pub status: ProgramStatus,
    pub bump: u8,
    pub _reserved: [u8; 64],
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum SetKind {
    /// Cards revealed instantly off-chain to anyone; never used for ranked/arena.
    Practice,
    /// Cards revealed only after a round closes; no reuse.
    Arena,
}

#[account]
#[derive(InitSpace)]
pub struct CandidateSet {
    pub set_id: u32,
    pub kind: SetKind,
    pub merkle_root: [u8; 32],
    pub leaf_count: u32,
    pub depth: u8,
    pub allow_reuse: bool,
    pub published_at: i64,
    /// sha256 of the full candidate list JSON, published after the set is retired.
    pub retired_list_hash: [u8; 32],
    pub used_count: u32,
    pub bump: u8,
    pub _reserved: [u8; 32],
    pub used_bitmap: [u8; BITMAP_BYTES],
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum RoundKind {
    /// No on-chain picks. Commitment + draw + reveal only (wallet-less players).
    Practice,
    /// Wallet-signed picks, zero stake (daily challenge / leaderboard).
    Ranked,
    /// Wallet-signed picks with USDC stake, parimutuel per card.
    Arena,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace)]
pub enum RoundStatus {
    /// Created, waiting for the seed slot to pass.
    AwaitingDraw,
    /// Cards drawn; picks open between open_ts and close_ts.
    Open,
    /// Every card revealed and verified; payouts claimable.
    Settled,
    /// Never revealed (or admin emergency); every stake refundable.
    Cancelled,
}

#[account]
#[derive(InitSpace)]
pub struct Round {
    pub round_id: u64,
    pub candidate_set: Pubkey,
    pub mint: Pubkey,
    pub vault: Pubkey,
    pub kind: RoundKind,
    pub status: RoundStatus,
    pub card_count: u8,
    pub sealed_picks: bool,
    pub fee_bps: u16,
    pub stake_per_card: u64,
    pub open_ts: i64,
    pub close_ts: i64,
    pub pick_reveal_deadline: i64,
    pub settle_deadline: i64,
    pub seed_slot: u64,
    pub drawn_slot: u64,
    pub seed: [u8; 32],
    pub card_indices: [u32; MAX_CARDS],
    pub revealed_mask: u16,
    /// bit i = 1 means card i is RUN.
    pub outcomes_mask: u16,
    pub run_counts: [u32; MAX_CARDS],
    pub entry_count: u32,
    pub revealed_entry_count: u32,
    pub claimed_count: u32,
    pub total_staked: u64,
    pub fee_amount: u64,
    pub total_paid: u64,
    pub fee_withdrawn: bool,
    pub bump: u8,
    pub vault_bump: u8,
    pub _reserved: [u8; 64],
}

#[account]
#[derive(InitSpace)]
pub struct PlayerEntry {
    pub round: Pubkey,
    pub player: Pubkey,
    pub rent_payer: Pubkey,
    pub picks_hash: [u8; 32],
    /// bit i = 1 means the player picked RUN for card i.
    pub picks_mask: u16,
    pub revealed: bool,
    pub stake_total: u64,
    pub submitted_at: i64,
    pub bump: u8,
    pub _reserved: [u8; 16],
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub enum PickInput {
    Plain { mask: u16 },
    Sealed { hash: [u8; 32] },
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct CardReveal {
    pub card_index: u8,
    pub outcome: u8,
    pub meta_hash: [u8; 32],
    pub salt: [u8; 32],
    pub proof: Vec<[u8; 32]>,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct CreateRoundArgs {
    pub round_id: u64,
    pub kind: RoundKind,
    pub card_count: u8,
    pub sealed_picks: bool,
    pub stake_per_card: u64,
    pub open_ts: i64,
    pub close_ts: i64,
    pub pick_reveal_secs: i64,
    pub settle_secs: i64,
}
