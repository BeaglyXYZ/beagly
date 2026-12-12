//! Quick: a player against the house vault. The deal is drawn by the program from SlotHashes,
//! every card is dealt once globally, and `quick_predict` + `quick_settle` fit in one transaction
//! (the relayer appends the reveal and pays the fee).
use anchor_lang::prelude::*;
use anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked};

use crate::constants::*;
use crate::error::BeaglyError;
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
