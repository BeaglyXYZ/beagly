//! Beagly: a RUG/RUN prediction game on real Solana tokens.
//! Design: docs/design/game-modes.md. Hash scheme: src/hashing.rs.
pub mod constants;
pub mod error;
pub mod hashing;
pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use error::BeaglyError;
pub use instructions::*;
pub use state::*;

declare_id!("96yLSsnGEEKHzgQs7AqXQDheepvXo6m36ghEWKTSZiDm");

#[program]
pub mod beagly {
    use super::*;

    // ---- Config and admins ----

    pub fn init_config(
        ctx: Context<InitConfig>,
        relayer: Pubkey,
        params: ConfigParams,
    ) -> Result<()> {
        admin::init_config_handler(ctx, relayer, params)
    }

    pub fn add_admin(ctx: Context<AuthorityOnly>, admin: Pubkey) -> Result<()> {
        admin::add_admin_handler(ctx, admin)
    }

    pub fn remove_admin(ctx: Context<AuthorityOnly>, admin: Pubkey) -> Result<()> {
        admin::remove_admin_handler(ctx, admin)
    }

    pub fn set_relayer(ctx: Context<AuthorityOnly>, relayer: Pubkey) -> Result<()> {
        admin::set_relayer_handler(ctx, relayer)
    }

    pub fn transfer_authority(ctx: Context<AuthorityOnly>, new_authority: Pubkey) -> Result<()> {
        admin::transfer_authority_handler(ctx, new_authority)
    }

    pub fn update_config(ctx: Context<AdminOnly>, params: ConfigParams) -> Result<()> {
        admin::update_config_handler(ctx, params)
    }

    pub fn set_pause(ctx: Context<AdminOnly>, paused: u8) -> Result<()> {
        admin::set_pause_handler(ctx, paused)
    }
}
