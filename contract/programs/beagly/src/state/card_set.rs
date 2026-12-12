use anchor_lang::prelude::*;

use crate::error::BeaglyError;
use crate::hashing;

/// Most leaves in one set (Merkle depth 14).
pub const MAX_DEPTH: u8 = 14;
pub const MAX_LEAVES: u32 = 1 << MAX_DEPTH;
/// Quick multipliers are capped by bounding the published RUG share.
pub const MIN_P_RUG_BPS: u16 = 500;
pub const MAX_P_RUG_BPS: u16 = 9_500;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub enum CardSetKind {
    /// No money; cards are reusable and revealed with `reveal_card`.
    Practice,
    /// Player against the house; every card is dealt once globally.
    Quick,
    /// Player against player; every card is drawn once globally.
    Royale,
}

/// A committed set of cards. PDA `["card_set", set_id u32 LE]`. Published before any card is
/// dealt; the operator cannot change it afterwards.
#[account]
pub struct CardSet {
    /// Layout version, `CardSet::VERSION` at publish.
    pub version: u8,
    pub set_id: u32,
    pub kind: CardSetKind,
    /// Root of the leaf tree (hash scheme v1, padded to 2^depth with zero leaves).
    pub merkle_root: [u8; 32],
    pub leaf_count: u32,
    pub depth: u8,
    /// Share of RUG outcomes in the set, in basis points. Sets the Quick multipliers.
    pub p_rug_bps: u16,
    /// Version of the public RUG/RUN rule that produced the outcomes.
    pub rule_version: u16,
    /// Quick only: fixed stake of every prediction on a card of this set, in token base units.
    /// Snapshotted into each deal, so a change only affects later deals. 0 for other kinds.
    pub stake: u64,
    pub publisher: Pubkey,
    pub published_at: i64,
    /// Next draw id; mixed into every draw seed so two draws never share a seed.
    pub draw_nonce: u64,
    pub used_count: u32,
    pub bump: u8,
    /// Zero bytes kept for fields added by later program versions without a realloc. Placed
    /// before `used` so every fixed field keeps a fixed offset (the bitmap length varies).
    pub _reserved: [u8; CardSet::RESERVED],
    /// Bit i set = leaf i was dealt. Empty for Practice sets (cards are reusable).
    pub used: Vec<u8>,
}

impl CardSet {
    pub const VERSION: u8 = 1;
    /// A few sets per season (rent paid by an admin), sized for e.g. a second root or a rule
    /// hash: two 32-byte values.
    pub const RESERVED: usize = 64;
    /// Space without the bitmap bytes (the last 4 are the bitmap's Vec length prefix).
    pub const BASE_SPACE: usize =
        1 + 4 + 1 + 32 + 4 + 1 + 2 + 2 + 8 + 32 + 8 + 8 + 4 + 1 + Self::RESERVED + 4;

    pub fn bitmap_len(kind: CardSetKind, leaf_count: u32) -> usize {
        match kind {
            CardSetKind::Practice => 0,
            _ => leaf_count.div_ceil(8) as usize,
        }
    }

    pub fn remaining(&self) -> u32 {
        self.leaf_count.saturating_sub(self.used_count)
    }

    fn is_used(&self, i: u32) -> bool {
        self.used[(i / 8) as usize] & (1 << (i % 8)) != 0
    }

    /// Draws one unused leaf: start at `rand % leaf_count`, probe forward (wrapping) to the next
    /// unused leaf, mark it used. Deterministic given the seed, so anyone can recompute it.
    pub fn draw_unused(&mut self, rand: u64) -> Result<u32> {
        require!(self.remaining() > 0, BeaglyError::CardsExhausted);
        let n = self.leaf_count;
        let mut i = (rand % n as u64) as u32;
        loop {
            // Skip whole bytes that are fully used.
            if i % 8 == 0 && i + 8 <= n && self.used[(i / 8) as usize] == 0xFF {
                i = (i + 8) % n;
                continue;
            }
            if !self.is_used(i) {
                self.used[(i / 8) as usize] |= 1 << (i % 8);
                self.used_count += 1;
                return Ok(i);
            }
            i = (i + 1) % n;
        }
    }

    /// Takes the next draw id.
    pub fn next_draw_id(&mut self) -> Result<u64> {
        let id = self.draw_nonce;
        self.draw_nonce = id.checked_add(1).ok_or(BeaglyError::MathOverflow)?;
        Ok(id)
    }

    /// Checks a revealed card against the committed root.
    pub fn verify_leaf(
        &self,
        leaf_index: u32,
        outcome: u8,
        meta_hash: &[u8; 32],
        salt: &[u8; 32],
        proof: &[[u8; 32]],
    ) -> Result<()> {
        require!(outcome <= 1, BeaglyError::InvalidOutcome);
        require!(leaf_index < self.leaf_count, BeaglyError::InvalidCardIndex);
        require!(
            proof.len() == self.depth as usize,
            BeaglyError::InvalidProofLength
        );
        let leaf = hashing::leaf_hash(self.set_id, leaf_index, outcome, meta_hash, salt);
        let root = hashing::merkle_root_from_proof(leaf, leaf_index, proof);
        require!(root == self.merkle_root, BeaglyError::CommitmentMismatch);
        Ok(())
    }
}

/// Reads the hash of the earliest produced slot >= `target` from the SlotHashes sysvar data
/// (u64 LE count, then (slot u64 LE, hash 32) entries, newest first).
pub fn find_slot_hash(data: &[u8], target: u64) -> Result<[u8; 32]> {
    require!(data.len() >= 8, BeaglyError::BadSlotHashes);
    let n = read_u64(data, 0) as usize;
    require!(
        n > 0 && data.len() >= 8 + n * 40,
        BeaglyError::BadSlotHashes
    );
    let slot_at = |i: usize| read_u64(data, 8 + i * 40);
    // The oldest entry must be <= target, otherwise the target may have scrolled out.
    require!(slot_at(n - 1) <= target, BeaglyError::SeedSlotExpired);
    let mut found: Option<usize> = None;
    for i in 0..n {
        if slot_at(i) >= target {
            found = Some(i);
        } else {
            break;
        }
    }
    let i = found.ok_or(BeaglyError::SeedSlotNotReached)?;
    let mut h = [0u8; 32];
    h.copy_from_slice(&data[16 + i * 40..48 + i * 40]);
    Ok(h)
}

fn read_u64(data: &[u8], at: usize) -> u64 {
    let mut b = [0u8; 8];
    b.copy_from_slice(&data[at..at + 8]);
    u64::from_le_bytes(b)
}
