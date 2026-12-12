//! Quick: a player against the house vault. The deal is drawn by the program from SlotHashes,
//! every card is dealt once globally, and `quick_predict` + `quick_settle` fit in one transaction
//! (the relayer appends the reveal and pays the fee).
use anchor_lang::prelude::*;
use anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked};

use crate::constants::*;
use crate::error::BeaglyError;
use crate::hashing;
use crate::state::*;
use crate::transfer::transfer_from_program;

// ---- fund_house ----

#[event]
pub struct HouseFunded {
    pub admin: Pubkey,
    pub amount: u64,
}

#[derive(Accounts)]
pub struct FundHouse<'info> {
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = mint, has_one = house_token,
        constraint = config.is_admin(&admin.key()) @ BeaglyError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [HOUSE_SEED], bump = house.bump)]
    pub house: Box<Account<'info, HouseVault>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, token::mint = mint, token::authority = admin, token::token_program = token_program)]
    pub admin_token: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub house_token: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
}

pub fn fund_house_handler(ctx: Context<FundHouse>, amount: u64) -> Result<()> {
    require!(amount > 0, BeaglyError::ZeroAmount);
    token_interface::transfer_checked(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.admin_token.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                to: ctx.accounts.house_token.to_account_info(),
                authority: ctx.accounts.admin.to_account_info(),
            },
        ),
        amount,
        ctx.accounts.mint.decimals,
    )?;
    let h = &mut ctx.accounts.house;
    h.total_funded = h
        .total_funded
        .checked_add(amount)
        .ok_or(BeaglyError::MathOverflow)?;
    emit!(HouseFunded {
        admin: ctx.accounts.admin.key(),
        amount,
    });
    Ok(())
}

// ---- withdraw_house ----

#[event]
pub struct HouseWithdrawn {
    pub amount: u64,
}

#[derive(Accounts)]
pub struct WithdrawHouse<'info> {
    pub authority: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ BeaglyError::Unauthorized,
        has_one = mint, has_one = house_token)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [HOUSE_SEED], bump = house.bump)]
    pub house: Box<Account<'info, HouseVault>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, token::mint = mint, token::token_program = token_program)]
    pub destination: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub house_token: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
}

/// Authority only; can never touch the amount reserved for open predictions.
pub fn withdraw_house_handler(ctx: Context<WithdrawHouse>, amount: u64) -> Result<()> {
    require!(amount > 0, BeaglyError::ZeroAmount);
    let free = ctx
        .accounts
        .house_token
        .amount
        .saturating_sub(ctx.accounts.house.reserved);
    require!(amount <= free, BeaglyError::InsufficientHouseFunds);
    let a = &ctx.accounts;
    transfer_from_program(
        &a.token_program,
        &a.house_token,
        &a.destination,
        &a.mint,
        a.config.to_account_info(),
        a.config.bump,
        amount,
    )?;
    let h = &mut ctx.accounts.house;
    h.total_withdrawn = h
        .total_withdrawn
        .checked_add(amount)
        .ok_or(BeaglyError::MathOverflow)?;
    emit!(HouseWithdrawn { amount });
    Ok(())
}

// ---- quick_deal ----

#[event]
pub struct QuickDealRequested {
    pub deal: Pubkey,
    pub player_account: Pubkey,
    pub card_set: Pubkey,
    pub draw_id: u64,
    pub seed_slot: u64,
}

#[derive(Accounts)]
pub struct QuickDealRequest<'info> {
    /// The owner or its session key.
    pub signer: Signer<'info>,
    /// Pays the deal's rent (the relayer).
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [PLAYER_SEED, player_account.owner.as_ref()], bump = player_account.bump)]
    pub player_account: Box<Account<'info, PlayerAccount>>,
    #[account(mut, seeds = [CARD_SET_SEED, card_set.set_id.to_le_bytes().as_ref()], bump = card_set.bump,
        constraint = card_set.kind == CardSetKind::Quick @ BeaglyError::WrongCardSetKind)]
    pub card_set: Box<Account<'info, CardSet>>,
    #[account(init, payer = payer, space = 8 + QuickDeal::INIT_SPACE,
        seeds = [QUICK_DEAL_SEED, player_account.key().as_ref(), player_account.deal_seq.to_le_bytes().as_ref()], bump)]
    pub quick_deal: Box<Account<'info, QuickDeal>>,
    pub system_program: Program<'info, System>,
}

/// Requests a deal. The cards are drawn later by `quick_draw` from the hash of a slot that does
/// not exist yet, so neither the player nor the relayer can choose them.
pub fn quick_deal_handler(ctx: Context<QuickDealRequest>) -> Result<()> {
    ctx.accounts.config.require_not_paused(PAUSE_QUICK)?;
    let clock = Clock::get()?;
    let p = &mut ctx.accounts.player_account;
    p.authorize_prediction(&ctx.accounts.signer.key(), 0, clock.unix_timestamp)?;
    let set = &mut ctx.accounts.card_set;
    require!(
        set.remaining() as usize >= DEAL_SIZE,
        BeaglyError::CardsExhausted
    );
    let d = &mut ctx.accounts.quick_deal;
    d.player_account = p.key();
    d.card_set = set.key();
    d.seq = p.deal_seq;
    d.draw_id = set.next_draw_id()?;
    d.seed_slot = clock.slot.checked_add(1).ok_or(BeaglyError::MathOverflow)?;
    d.status = DealStatus::AwaitingDraw;
    d.rent_payer = ctx.accounts.payer.key();
    d.bump = ctx.bumps.quick_deal;
    p.deal_seq = p.deal_seq.checked_add(1).ok_or(BeaglyError::MathOverflow)?;
    p.open_deals = p
        .open_deals
        .checked_add(1)
        .ok_or(BeaglyError::MathOverflow)?;
    emit!(QuickDealRequested {
        deal: d.key(),
        player_account: d.player_account,
        card_set: d.card_set,
        draw_id: d.draw_id,
        seed_slot: d.seed_slot,
    });
    Ok(())
}

// ---- quick_draw ----

#[event]
pub struct QuickDealt {
    pub deal: Pubkey,
    pub seed: [u8; 32],
    pub cards: [u32; DEAL_SIZE],
}

#[derive(Accounts)]
pub struct QuickDraw<'info> {
    #[account(mut, seeds = [QUICK_DEAL_SEED, quick_deal.player_account.as_ref(), quick_deal.seq.to_le_bytes().as_ref()],
        bump = quick_deal.bump, has_one = card_set)]
    pub quick_deal: Box<Account<'info, QuickDeal>>,
    #[account(mut)]
    pub card_set: Box<Account<'info, CardSet>>,
    /// CHECK: the SlotHashes sysvar, read by address (too large to deserialize).
    #[account(address = SLOT_HASHES_ID)]
    pub slot_hashes: UncheckedAccount<'info>,
}

/// Permissionless crank: draws the deal's cards from the seed slot's hash and marks them used.
pub fn quick_draw_handler(ctx: Context<QuickDraw>) -> Result<()> {
    let d = &mut ctx.accounts.quick_deal;
    require!(
        d.status == DealStatus::AwaitingDraw,
        BeaglyError::WrongDealStatus
    );
    require!(
        Clock::get()?.slot > d.seed_slot,
        BeaglyError::SeedSlotNotReached
    );
    let slot_hash = find_slot_hash(&ctx.accounts.slot_hashes.try_borrow_data()?, d.seed_slot)?;
    let set = &mut ctx.accounts.card_set;
    let seed = hashing::draw_seed(d.draw_id, d.seed_slot, &slot_hash, &set.merkle_root);
    for i in 0..DEAL_SIZE {
        d.cards[i] = set.draw_unused(hashing::draw_rand(&seed, i as u8))?;
    }
    d.status = DealStatus::Dealt;
    emit!(QuickDealt {
        deal: d.key(),
        seed,
        cards: d.cards,
    });
    Ok(())
}

// ---- quick_predict ----

#[event]
pub struct QuickPredicted {
    pub deal: Pubkey,
    pub card_index: u8,
    pub leaf_index: u32,
    pub side: u8,
    pub stake: u64,
    pub payout_if_right: u64,
}

#[derive(Accounts)]
pub struct QuickPredict<'info> {
    /// The owner or its session key.
    pub signer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = house_token)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [HOUSE_SEED], bump = house.bump)]
    pub house: Box<Account<'info, HouseVault>>,
    pub house_token: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut, seeds = [PLAYER_SEED, player_account.owner.as_ref()], bump = player_account.bump)]
    pub player_account: Box<Account<'info, PlayerAccount>>,
    #[account(mut, seeds = [QUICK_DEAL_SEED, player_account.key().as_ref(), quick_deal.seq.to_le_bytes().as_ref()],
        bump = quick_deal.bump, has_one = player_account, has_one = card_set)]
    pub quick_deal: Box<Account<'info, QuickDeal>>,
    pub card_set: Box<Account<'info, CardSet>>,
}

pub fn quick_predict_handler(
    ctx: Context<QuickPredict>,
    card_index: u8,
    side: u8,
    stake: u64,
) -> Result<()> {
    let config = &ctx.accounts.config;
    config.require_not_paused(PAUSE_QUICK)?;
    let params = config.params;
    let now = Clock::get()?.unix_timestamp;
    let d = &mut ctx.accounts.quick_deal;
    require!(d.status == DealStatus::Dealt, BeaglyError::WrongDealStatus);
    let i = card_index as usize;
    require!(i < DEAL_SIZE, BeaglyError::InvalidCardIndex);
    require!(
        d.predicted_mask & (1 << i) == 0,
        BeaglyError::AlreadyPredicted
    );
    require!(side <= SIDE_RUG, BeaglyError::InvalidOutcome);
    require!(stake >= params.quick_min_stake, BeaglyError::StakeTooSmall);

    let p = &mut ctx.accounts.player_account;
    p.authorize_prediction(&ctx.accounts.signer.key(), stake, now)?;
    let day = now.div_euclid(86_400);
    if p.quick_day != day {
        p.quick_day = day;
        p.quick_day_staked = 0;
    }
    let staked = p
        .quick_day_staked
        .checked_add(stake)
        .ok_or(BeaglyError::MathOverflow)?;
    require!(
        staked <= params.quick_daily_limit,
        BeaglyError::DailyLimitExceeded
    );
    p.quick_day_staked = staked;
    p.debit(stake)?;

    let payout = quick_payout(
        stake,
        side,
        ctx.accounts.card_set.p_rug_bps,
        params.house_edge_bps,
    )?;
    let profit = payout.saturating_sub(stake);
    let h = &mut ctx.accounts.house;
    let free = ctx.accounts.house_token.amount.saturating_sub(h.reserved);
    let cap = (free as u128) * (params.max_liability_bps as u128) / (BPS as u128);
    require!((profit as u128) <= cap, BeaglyError::LiabilityCapExceeded);
    h.reserved = h
        .reserved
        .checked_add(profit)
        .ok_or(BeaglyError::MathOverflow)?;
    h.predictions = h
        .predictions
        .checked_add(1)
        .ok_or(BeaglyError::MathOverflow)?;

    d.sides[i] = side;
    d.stakes[i] = stake;
    d.payouts[i] = payout;
    d.predicted_at[i] = now;
    d.predicted_mask |= 1 << i;
    emit!(QuickPredicted {
        deal: d.key(),
        card_index,
        leaf_index: d.cards[i],
        side,
        stake,
        payout_if_right: payout,
    });
    Ok(())
}
