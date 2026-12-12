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
