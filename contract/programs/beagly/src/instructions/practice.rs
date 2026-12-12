//! Practice: no money, cards reusable. Anyone holding a card's preimage (the backend) can prove
//! its outcome against the committed root. Nothing about an outcome is stored or emitted before
//! this instruction runs.
use anchor_lang::prelude::*;

use crate::constants::*;
use crate::error::BeaglyError;
use crate::state::*;

#[event]
pub struct CardRevealed {
    pub set_id: u32,
    pub leaf_index: u32,
    pub outcome: u8,
    pub meta_hash: [u8; 32],
}

#[derive(Accounts)]
pub struct RevealCard<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [CARD_SET_SEED, card_set.set_id.to_le_bytes().as_ref()], bump = card_set.bump,
        constraint = card_set.kind == CardSetKind::Practice @ BeaglyError::WrongCardSetKind)]
    pub card_set: Box<Account<'info, CardSet>>,
}

pub fn reveal_card_handler(
    ctx: Context<RevealCard>,
    leaf_index: u32,
    outcome: u8,
    meta_hash: [u8; 32],
    salt: [u8; 32],
    proof: Vec<[u8; 32]>,
) -> Result<()> {
    ctx.accounts.config.require_not_paused(PAUSE_PRACTICE)?;
    let set = &ctx.accounts.card_set;
    set.verify_leaf(leaf_index, outcome, &meta_hash, &salt, &proof)?;
    emit!(CardRevealed {
        set_id: set.set_id,
        leaf_index,
        outcome,
        meta_hash,
    });
    Ok(())
}
