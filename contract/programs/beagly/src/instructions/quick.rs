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
        .saturating_sub(ctx.accounts.house.reserved_liability);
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

// ---- quick_request_deal ----

#[event]
pub struct QuickDealRequested {
    pub deal: Pubkey,
    pub player_account: Pubkey,
    pub card_set: Pubkey,
    pub draw_id: u64,
    pub seed_slot: u64,
    pub count: u8,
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
pub fn quick_request_deal_handler(ctx: Context<QuickDealRequest>, count: u8) -> Result<()> {
    ctx.accounts.config.require_not_paused(PAUSE_QUICK)?;
    require!(
        count >= 1 && count as usize <= MAX_DEAL_SIZE,
        BeaglyError::InvalidParams
    );
    let clock = Clock::get()?;
    let p = &mut ctx.accounts.player_account;
    p.authorize_prediction(&ctx.accounts.signer.key(), 0, clock.unix_timestamp)?;
    let set = &mut ctx.accounts.card_set;
    require!(set.remaining() >= count as u32, BeaglyError::CardsExhausted);
    let d = &mut ctx.accounts.quick_deal;
    d.version = QuickDeal::VERSION;
    d.player_account = p.key();
    d.card_set = set.key();
    d.seq = p.deal_seq;
    d.draw_id = set.next_draw_id()?;
    d.stake = set.stake;
    d.seed_slot = clock.slot.checked_add(1).ok_or(BeaglyError::MathOverflow)?;
    d.expires_at = clock
        .unix_timestamp
        .checked_add(ctx.accounts.config.params.quick_deal_ttl_secs)
        .ok_or(BeaglyError::MathOverflow)?;
    d.status = DealStatus::AwaitingDraw;
    d.count = count;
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
        count,
    });
    Ok(())
}

// ---- quick_draw ----

#[event]
pub struct QuickDealt {
    pub deal: Pubkey,
    pub seed: [u8; 32],
    /// Valid up to `count`; the rest are 0.
    pub cards: [u32; MAX_DEAL_SIZE],
    pub count: u8,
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
    for i in 0..d.count as usize {
        d.cards[i] = set.draw_unused(hashing::draw_rand(&seed, i as u8))?;
    }
    d.status = DealStatus::Dealt;
    emit!(QuickDealt {
        deal: d.key(),
        seed,
        cards: d.cards,
        count: d.count,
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

pub fn quick_predict_handler(ctx: Context<QuickPredict>, card_index: u8, side: u8) -> Result<()> {
    let config = &ctx.accounts.config;
    config.require_not_paused(PAUSE_QUICK)?;
    let params = config.params;
    let now = Clock::get()?.unix_timestamp;
    let d = &mut ctx.accounts.quick_deal;
    require!(d.status == DealStatus::Dealt, BeaglyError::WrongDealStatus);
    require!(now < d.expires_at, BeaglyError::DealExpired);
    let i = card_index as usize;
    require!(i < d.count as usize, BeaglyError::InvalidCardIndex);
    require!(
        d.predicted_mask & (1 << i) == 0,
        BeaglyError::AlreadyPredicted
    );
    require!(side <= SIDE_RUG, BeaglyError::InvalidOutcome);
    let stake = d.stake;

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
    let free = ctx
        .accounts
        .house_token
        .amount
        .saturating_sub(h.reserved_liability);
    let cap = (free as u128) * (params.max_liability_bps as u128) / (BPS as u128);
    require!((profit as u128) <= cap, BeaglyError::LiabilityCapExceeded);
    h.reserved_liability = h
        .reserved_liability
        .checked_add(profit)
        .ok_or(BeaglyError::MathOverflow)?;
    h.predictions = h
        .predictions
        .checked_add(1)
        .ok_or(BeaglyError::MathOverflow)?;

    d.sides[i] = side;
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

// ---- quick_settle ----

#[event]
pub struct QuickSettled {
    pub deal: Pubkey,
    pub player_account: Pubkey,
    pub card_index: u8,
    pub leaf_index: u32,
    pub outcome: u8,
    pub side: u8,
    pub stake: u64,
    /// Amount credited to the player's balance (0 when wrong).
    pub credited: u64,
    pub meta_hash: [u8; 32],
    /// True when paid by `quick_claim_timeout` (no reveal arrived in time).
    pub timeout: bool,
}

#[derive(Accounts)]
pub struct QuickResolve<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = mint, has_one = pool_token, has_one = house_token)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [HOUSE_SEED], bump = house.bump)]
    pub house: Box<Account<'info, HouseVault>>,
    #[account(mut, seeds = [PLAYER_SEED, player_account.owner.as_ref()], bump = player_account.bump)]
    pub player_account: Box<Account<'info, PlayerAccount>>,
    #[account(mut, seeds = [QUICK_DEAL_SEED, player_account.key().as_ref(), quick_deal.seq.to_le_bytes().as_ref()],
        bump = quick_deal.bump, has_one = player_account, has_one = card_set)]
    pub quick_deal: Box<Account<'info, QuickDeal>>,
    pub card_set: Box<Account<'info, CardSet>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut)]
    pub pool_token: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub house_token: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
}

fn pending_index(d: &QuickDeal, card_index: u8) -> Result<usize> {
    let i = card_index as usize;
    require!(i < d.count as usize, BeaglyError::InvalidCardIndex);
    require!(d.predicted_mask & (1 << i) != 0, BeaglyError::NotPredicted);
    require!(d.settled_mask & (1 << i) == 0, BeaglyError::AlreadySettled);
    Ok(i)
}

/// Releases the reservation, books the result and moves tokens between pool and house.
fn resolve(a: &mut QuickResolve, i: usize, right: bool, timeout: bool) -> Result<u64> {
    let d = &mut a.quick_deal;
    let (stake, payout) = (d.stake, d.payouts[i]);
    let profit = payout.saturating_sub(stake);
    d.settled_mask |= 1 << i;
    let h = &mut a.house;
    h.reserved_liability = h.reserved_liability.saturating_sub(profit);
    let bump = a.config.bump;
    let cfg = a.config.to_account_info();
    if right {
        a.player_account.credit(payout)?;
        if payout >= stake {
            transfer_from_program(
                &a.token_program,
                &a.house_token,
                &a.pool_token,
                &a.mint,
                cfg,
                bump,
                profit,
            )?;
            h.total_paid = h
                .total_paid
                .checked_add(profit)
                .ok_or(BeaglyError::MathOverflow)?;
        } else {
            // Multiplier below 1 (high edge on a lopsided set): the house keeps the difference.
            let kept = stake - payout;
            transfer_from_program(
                &a.token_program,
                &a.pool_token,
                &a.house_token,
                &a.mint,
                cfg,
                bump,
                kept,
            )?;
            h.total_won = h
                .total_won
                .checked_add(kept)
                .ok_or(BeaglyError::MathOverflow)?;
        }
        if timeout {
            h.timeouts = h.timeouts.checked_add(1).ok_or(BeaglyError::MathOverflow)?;
        } else {
            h.player_wins = h
                .player_wins
                .checked_add(1)
                .ok_or(BeaglyError::MathOverflow)?;
        }
        Ok(payout)
    } else {
        transfer_from_program(
            &a.token_program,
            &a.pool_token,
            &a.house_token,
            &a.mint,
            cfg,
            bump,
            stake,
        )?;
        h.total_won = h
            .total_won
            .checked_add(stake)
            .ok_or(BeaglyError::MathOverflow)?;
        h.player_losses = h
            .player_losses
            .checked_add(1)
            .ok_or(BeaglyError::MathOverflow)?;
        Ok(0)
    }
}

/// Permissionless: reveals the card (Merkle proof) and settles its prediction. Only predicted
/// cards can be revealed here, so no Quick outcome becomes public before someone stakes on it.
pub fn quick_settle_handler(
    ctx: Context<QuickResolve>,
    card_index: u8,
    outcome: u8,
    meta_hash: [u8; 32],
    salt: [u8; 32],
    proof: Vec<[u8; 32]>,
) -> Result<()> {
    let a = ctx.accounts;
    let i = pending_index(&a.quick_deal, card_index)?;
    let leaf_index = a.quick_deal.cards[i];
    a.card_set
        .verify_leaf(leaf_index, outcome, &meta_hash, &salt, &proof)?;
    let side = a.quick_deal.sides[i];
    let credited = resolve(a, i, side == outcome, false)?;
    emit!(QuickSettled {
        deal: a.quick_deal.key(),
        player_account: a.player_account.key(),
        card_index,
        leaf_index,
        outcome,
        side,
        stake: a.quick_deal.stake,
        credited,
        meta_hash,
        timeout: false,
    });
    Ok(())
}

// ---- quick_claim_timeout ----

/// Permissionless: if no reveal arrived within the timeout, the prediction is paid as right.
/// Withholding a reveal therefore only ever costs the house.
pub fn quick_claim_timeout_handler(ctx: Context<QuickResolve>, card_index: u8) -> Result<()> {
    let a = ctx.accounts;
    let i = pending_index(&a.quick_deal, card_index)?;
    let due = a.quick_deal.predicted_at[i]
        .checked_add(a.config.params.quick_reveal_timeout_secs)
        .ok_or(BeaglyError::MathOverflow)?;
    require!(
        Clock::get()?.unix_timestamp >= due,
        BeaglyError::RevealTimeoutNotReached
    );
    let credited = resolve(a, i, true, true)?;
    emit!(QuickSettled {
        deal: a.quick_deal.key(),
        player_account: a.player_account.key(),
        card_index,
        leaf_index: a.quick_deal.cards[i],
        outcome: u8::MAX,
        side: a.quick_deal.sides[i],
        stake: a.quick_deal.stake,
        credited,
        meta_hash: [0u8; 32],
        timeout: true,
    });
    Ok(())
}

// ---- close_quick_deal ----

#[derive(Accounts)]
pub struct CloseQuickDeal<'info> {
    /// The owner or its session key.
    pub signer: Signer<'info>,
    #[account(mut, seeds = [PLAYER_SEED, player_account.owner.as_ref()], bump = player_account.bump)]
    pub player_account: Box<Account<'info, PlayerAccount>>,
    #[account(mut, seeds = [QUICK_DEAL_SEED, player_account.key().as_ref(), quick_deal.seq.to_le_bytes().as_ref()],
        bump = quick_deal.bump, has_one = player_account, has_one = rent_payer, close = rent_payer)]
    pub quick_deal: Box<Account<'info, QuickDeal>>,
    /// CHECK: receives the deal's rent; must match `quick_deal.rent_payer`.
    #[account(mut)]
    pub rent_payer: UncheckedAccount<'info>,
}

/// Closes a deal once every prediction on it is settled. A deal that was never drawn can only
/// be closed after its seed slot left SlotHashes, so a player cannot reroll cards.
pub fn close_quick_deal_handler(ctx: Context<CloseQuickDeal>) -> Result<()> {
    let p = &mut ctx.accounts.player_account;
    let signer = ctx.accounts.signer.key();
    require!(
        signer == p.owner || (signer == p.session_key && p.session_key != Pubkey::default()),
        BeaglyError::Unauthorized
    );
    let d = &ctx.accounts.quick_deal;
    let closable = match d.status {
        DealStatus::Dealt => !d.has_pending(),
        DealStatus::AwaitingDraw => {
            Clock::get()?.slot > d.seed_slot.saturating_add(SLOT_HASHES_WINDOW)
        }
    };
    require!(closable, BeaglyError::DealNotClosable);
    p.open_deals = p.open_deals.saturating_sub(1);
    Ok(())
}
