//! Deposit once, then play with a session key. Deposit and `set_session` fit in one transaction
//! (one wallet signature). Only the main wallet withdraws.
use anchor_lang::prelude::*;
use anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked};

use crate::constants::*;
use crate::error::BeaglyError;
use crate::state::*;

// ---- deposit ----

#[event]
pub struct Deposited {
    pub owner: Pubkey,
    pub amount: u64,
    pub balance: u64,
}

#[derive(Accounts)]
pub struct Deposit<'info> {
    pub owner: Signer<'info>,
    /// Pays the player account's rent on first deposit (the relayer, or the owner).
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = mint, has_one = pool_token)]
    pub config: Box<Account<'info, Config>>,
    #[account(init_if_needed, payer = payer, space = 8 + PlayerAccount::INIT_SPACE,
        seeds = [PLAYER_SEED, owner.key().as_ref()], bump)]
    pub player_account: Box<Account<'info, PlayerAccount>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, token::mint = mint, token::authority = owner, token::token_program = token_program)]
    pub owner_token: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub pool_token: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

pub fn deposit_handler(ctx: Context<Deposit>, amount: u64) -> Result<()> {
    require!(amount > 0, BeaglyError::ZeroAmount);
    let owner = ctx.accounts.owner.key();
    let p = &mut ctx.accounts.player_account;
    if p.owner == Pubkey::default() {
        p.version = PlayerAccount::VERSION;
        p.owner = owner;
        p.rent_payer = ctx.accounts.payer.key();
        p.bump = ctx.bumps.player_account;
    }
    token_interface::transfer_checked(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.owner_token.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                to: ctx.accounts.pool_token.to_account_info(),
                authority: ctx.accounts.owner.to_account_info(),
            },
        ),
        amount,
        ctx.accounts.mint.decimals,
    )?;
    p.credit(amount)?;
    emit!(Deposited {
        owner,
        amount,
        balance: p.balance,
    });
    Ok(())
}

// ---- session ----

#[event]
pub struct SessionSet {
    pub owner: Pubkey,
    pub session_key: Pubkey,
    pub expiry: i64,
    pub limit: u64,
}

#[derive(Accounts)]
pub struct OwnerOnly<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [PLAYER_SEED, owner.key().as_ref()], bump = player_account.bump, has_one = owner)]
    pub player_account: Box<Account<'info, PlayerAccount>>,
}

pub fn set_session_handler(
    ctx: Context<OwnerOnly>,
    session_key: Pubkey,
    expiry: i64,
    limit: u64,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let p = &mut ctx.accounts.player_account;
    require!(
        session_key != Pubkey::default() && session_key != p.owner,
        BeaglyError::InvalidSession
    );
    let max = now
        .checked_add(MAX_SESSION_SECS)
        .ok_or(BeaglyError::MathOverflow)?;
    require!(expiry > now && expiry <= max, BeaglyError::InvalidSession);
    p.session_key = session_key;
    p.session_expiry = expiry;
    p.session_limit = limit;
    p.session_spent = 0;
    emit!(SessionSet {
        owner: p.owner,
        session_key,
        expiry,
        limit,
    });
    Ok(())
}

pub fn revoke_session_handler(ctx: Context<OwnerOnly>) -> Result<()> {
    let p = &mut ctx.accounts.player_account;
    p.session_key = Pubkey::default();
    p.session_expiry = 0;
    p.session_limit = 0;
    p.session_spent = 0;
    emit!(SessionSet {
        owner: p.owner,
        session_key: Pubkey::default(),
        expiry: 0,
        limit: 0,
    });
    Ok(())
}

// ---- withdraw ----

#[event]
pub struct Withdrawn {
    pub owner: Pubkey,
    pub amount: u64,
    pub balance: u64,
}

#[derive(Accounts)]
pub struct Withdraw<'info> {
    /// The main wallet. A session key can never sign here: the PDA is derived from this key.
    pub owner: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = mint, has_one = pool_token)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [PLAYER_SEED, owner.key().as_ref()], bump = player_account.bump, has_one = owner)]
    pub player_account: Box<Account<'info, PlayerAccount>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut, token::mint = mint, token::token_program = token_program)]
    pub destination: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub pool_token: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
}

pub fn withdraw_handler(ctx: Context<Withdraw>, amount: u64) -> Result<()> {
    // Second binary of the e2e upgrade test only: shows the upgraded code is what runs.
    // Never enabled for a deploy (scripts/program.sh refuses a binary that has it).
    #[cfg(feature = "upgrade-probe")]
    msg!("beagly:upgrade-probe");
    require!(amount > 0, BeaglyError::ZeroAmount);
    let p = &mut ctx.accounts.player_account;
    p.debit(amount)?;
    let seeds: &[&[u8]] = &[CONFIG_SEED, &[ctx.accounts.config.bump]];
    token_interface::transfer_checked(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            TransferChecked {
                from: ctx.accounts.pool_token.to_account_info(),
                mint: ctx.accounts.mint.to_account_info(),
                to: ctx.accounts.destination.to_account_info(),
                authority: ctx.accounts.config.to_account_info(),
            },
            &[seeds],
        ),
        amount,
        ctx.accounts.mint.decimals,
    )?;
    emit!(Withdrawn {
        owner: p.owner,
        amount,
        balance: p.balance,
    });
    Ok(())
}

// ---- close ----

#[derive(Accounts)]
pub struct ClosePlayerAccount<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [PLAYER_SEED, owner.key().as_ref()], bump = player_account.bump,
        has_one = owner, has_one = rent_payer, close = rent_payer)]
    pub player_account: Box<Account<'info, PlayerAccount>>,
    /// CHECK: receives the rent back; must match `player_account.rent_payer`.
    #[account(mut)]
    pub rent_payer: UncheckedAccount<'info>,
}

pub fn close_player_account_handler(ctx: Context<ClosePlayerAccount>) -> Result<()> {
    let p = &ctx.accounts.player_account;
    require!(
        p.balance == 0 && p.open_deals == 0 && p.open_rooms == 0,
        BeaglyError::PlayerAccountInUse
    );
    Ok(())
}
