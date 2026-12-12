//! Card set commitment (Config authority). The root is published before any card is dealt.
//! Only the authority may publish or change a stake: whoever publishes a Quick set knows its
//! answers and sets `p_rug_bps`, which the program cannot check against the leaves.
use anchor_lang::prelude::*;

use crate::constants::*;
use crate::error::BeaglyError;
use crate::state::*;

#[event]
pub struct CardSetPublished {
    pub set_id: u32,
    pub kind: CardSetKind,
    pub merkle_root: [u8; 32],
    pub leaf_count: u32,
    pub depth: u8,
    pub p_rug_bps: u16,
    pub rule_version: u16,
    pub stake: u64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, Debug)]
pub struct PublishCardSetArgs {
    pub set_id: u32,
    pub kind: CardSetKind,
    pub merkle_root: [u8; 32],
    pub leaf_count: u32,
    pub depth: u8,
    pub p_rug_bps: u16,
    pub rule_version: u16,
    pub stake: u64,
}

#[derive(Accounts)]
#[instruction(args: PublishCardSetArgs)]
pub struct PublishCardSet<'info> {
    /// Must be `Config.authority`; any other admin is refused.
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump,
        constraint = config.authority == admin.key() @ BeaglyError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = admin,
        space = 8 + CardSet::BASE_SPACE + CardSet::bitmap_len(args.kind, args.leaf_count),
        seeds = [CARD_SET_SEED, args.set_id.to_le_bytes().as_ref()], bump)]
    pub card_set: Box<Account<'info, CardSet>>,
    pub system_program: Program<'info, System>,
}

pub fn publish_card_set_handler(
    ctx: Context<PublishCardSet>,
    args: PublishCardSetArgs,
) -> Result<()> {
    require!(
        args.leaf_count > 0 && args.leaf_count <= MAX_LEAVES && args.depth <= MAX_DEPTH,
        BeaglyError::InvalidCardSet
    );
    require!(
        (1u64 << args.depth) >= args.leaf_count as u64,
        BeaglyError::InvalidCardSet
    );
    require!(args.p_rug_bps as u64 <= BPS, BeaglyError::InvalidCardSet);
    if args.kind == CardSetKind::Quick {
        require!(
            (MIN_P_RUG_BPS..=MAX_P_RUG_BPS).contains(&args.p_rug_bps),
            BeaglyError::InvalidCardSet
        );
        require!(args.stake > 0, BeaglyError::InvalidCardSet);
    } else {
        require!(args.stake == 0, BeaglyError::InvalidCardSet);
    }
    let s = &mut ctx.accounts.card_set;
    s.version = CardSet::VERSION;
    s.set_id = args.set_id;
    s.kind = args.kind;
    s.merkle_root = args.merkle_root;
    s.leaf_count = args.leaf_count;
    s.depth = args.depth;
    s.p_rug_bps = args.p_rug_bps;
    s.rule_version = args.rule_version;
    s.stake = args.stake;
    s.publisher = ctx.accounts.admin.key();
    s.published_at = Clock::get()?.unix_timestamp;
    s.draw_nonce = 0;
    s.used_count = 0;
    s.bump = ctx.bumps.card_set;
    s.used = vec![0u8; CardSet::bitmap_len(args.kind, args.leaf_count)];
    emit!(CardSetPublished {
        set_id: args.set_id,
        kind: args.kind,
        merkle_root: args.merkle_root,
        leaf_count: args.leaf_count,
        depth: args.depth,
        p_rug_bps: args.p_rug_bps,
        rule_version: args.rule_version,
        stake: args.stake,
    });
    Ok(())
}

// ---- set_card_set_stake ----

#[event]
pub struct CardSetStakeUpdated {
    pub set_id: u32,
    pub stake: u64,
}

#[derive(Accounts)]
pub struct SetCardSetStake<'info> {
    /// Must be `Config.authority`; any other admin is refused.
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump,
        constraint = config.authority == admin.key() @ BeaglyError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [CARD_SET_SEED, card_set.set_id.to_le_bytes().as_ref()], bump = card_set.bump,
        constraint = card_set.kind == CardSetKind::Quick @ BeaglyError::WrongCardSetKind)]
    pub card_set: Box<Account<'info, CardSet>>,
}

/// Changes the fixed stake of a Quick set. Deals already requested keep the stake they snapshotted.
pub fn set_card_set_stake_handler(ctx: Context<SetCardSetStake>, stake: u64) -> Result<()> {
    require!(stake > 0, BeaglyError::InvalidParams);
    let s = &mut ctx.accounts.card_set;
    s.stake = stake;
    emit!(CardSetStakeUpdated {
        set_id: s.set_id,
        stake,
    });
    Ok(())
}
