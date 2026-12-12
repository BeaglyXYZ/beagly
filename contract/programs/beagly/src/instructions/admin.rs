//! Config, admin list and pause. Only the authority edits the admin list, the relayer and the
//! Quick parameters (they bound what the house can lose); any admin may set the pause flags.
use anchor_lang::prelude::*;
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};

use crate::constants::*;
use crate::error::BeaglyError;
use crate::state::*;

#[event]
pub struct ConfigUpdated {
    pub params: ConfigParams,
}
#[event]
pub struct AdminAdded {
    pub admin: Pubkey,
}
#[event]
pub struct AdminRemoved {
    pub admin: Pubkey,
}
#[event]
pub struct PauseChanged {
    pub paused: u8,
}

#[derive(Accounts)]
pub struct InitConfig<'info> {
    /// Must be the program's upgrade authority, so nobody can front-run initialization.
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(init, payer = authority, space = 8 + Config::INIT_SPACE, seeds = [CONFIG_SEED], bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(init, payer = authority, space = 8 + HouseVault::INIT_SPACE, seeds = [HOUSE_SEED], bump)]
    pub house: Box<Account<'info, HouseVault>>,
    #[account(mint::token_program = token_program)]
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(init, payer = authority, seeds = [POOL_TOKEN_SEED], bump,
        token::mint = mint, token::authority = config, token::token_program = token_program)]
    pub pool_token: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(init, payer = authority, seeds = [HOUSE_TOKEN_SEED], bump,
        token::mint = mint, token::authority = config, token::token_program = token_program)]
    pub house_token: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(constraint = program.programdata_address()? == Some(program_data.key()) @ BeaglyError::Unauthorized)]
    pub program: Program<'info, crate::program::Beagly>,
    #[account(constraint = program_data.upgrade_authority_address == Some(authority.key()) @ BeaglyError::Unauthorized)]
    pub program_data: Account<'info, ProgramData>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

pub fn init_config_handler(
    ctx: Context<InitConfig>,
    relayer: Pubkey,
    params: ConfigParams,
) -> Result<()> {
    params.validate()?;
    let c = &mut ctx.accounts.config;
    c.version = Config::VERSION;
    c.authority = ctx.accounts.authority.key();
    c.relayer = relayer;
    c.mint = ctx.accounts.mint.key();
    c.pool_token = ctx.accounts.pool_token.key();
    c.house_token = ctx.accounts.house_token.key();
    c.admins = [Pubkey::default(); MAX_ADMINS];
    c.admin_count = 0;
    c.params = params;
    c.paused = 0;
    c.bump = ctx.bumps.config;
    c.pool_token_bump = ctx.bumps.pool_token;
    c.house_token_bump = ctx.bumps.house_token;
    ctx.accounts.house.version = HouseVault::VERSION;
    ctx.accounts.house.bump = ctx.bumps.house;
    emit!(ConfigUpdated { params });
    Ok(())
}

#[derive(Accounts)]
pub struct AuthorityOnly<'info> {
    pub authority: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump, has_one = authority @ BeaglyError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
}

pub fn add_admin_handler(ctx: Context<AuthorityOnly>, admin: Pubkey) -> Result<()> {
    let c = &mut ctx.accounts.config;
    require!(!c.is_admin(&admin), BeaglyError::AlreadyAdmin);
    let n = c.admin_count as usize;
    require!(n < MAX_ADMINS, BeaglyError::AdminListFull);
    c.admins[n] = admin;
    c.admin_count += 1;
    emit!(AdminAdded { admin });
    Ok(())
}

pub fn remove_admin_handler(ctx: Context<AuthorityOnly>, admin: Pubkey) -> Result<()> {
    let c = &mut ctx.accounts.config;
    let n = c.admin_count as usize;
    let i = c.admins[..n]
        .iter()
        .position(|a| *a == admin)
        .ok_or(BeaglyError::NotAdmin)?;
    c.admins[i] = c.admins[n - 1];
    c.admins[n - 1] = Pubkey::default();
    c.admin_count -= 1;
    emit!(AdminRemoved { admin });
    Ok(())
}

pub fn set_relayer_handler(ctx: Context<AuthorityOnly>, relayer: Pubkey) -> Result<()> {
    ctx.accounts.config.relayer = relayer;
    Ok(())
}

pub fn transfer_authority_handler(
    ctx: Context<AuthorityOnly>,
    new_authority: Pubkey,
) -> Result<()> {
    require!(
        new_authority != Pubkey::default(),
        BeaglyError::InvalidParams
    );
    ctx.accounts.config.authority = new_authority;
    Ok(())
}

#[derive(Accounts)]
pub struct AdminOnly<'info> {
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump,
        constraint = config.is_admin(&admin.key()) @ BeaglyError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
}

/// Same accounts as `AdminOnly`, but the signer must be `Config.authority`: these parameters
/// (house edge, max liability, daily limit, reveal timeout) decide how much the house can lose.
/// The field keeps the name `admin` so clients built against the IDL do not change.
#[derive(Accounts)]
pub struct UpdateConfig<'info> {
    /// Must be `Config.authority`; any other admin is refused.
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump,
        constraint = config.authority == admin.key() @ BeaglyError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
}

pub fn update_config_handler(ctx: Context<UpdateConfig>, params: ConfigParams) -> Result<()> {
    params.validate()?;
    ctx.accounts.config.params = params;
    emit!(ConfigUpdated { params });
    Ok(())
}

/// Any admin. Pausing only stops new play (deals, predictions, Practice reveals, new rooms and
/// joins); settles, timeout claims, room claims and cancels, and withdrawals never check it.
pub fn set_pause_handler(ctx: Context<AdminOnly>, paused: u8) -> Result<()> {
    require!(paused & !PAUSE_ALL == 0, BeaglyError::InvalidParams);
    ctx.accounts.config.paused = paused;
    emit!(PauseChanged { paused });
    Ok(())
}
