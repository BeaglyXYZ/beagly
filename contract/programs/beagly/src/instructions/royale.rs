//! Battle Royale: players against each other, elimination per round. Each round one card is
//! drawn from SlotHashes, picks are sealed (sha256 commitment) then revealed, the card is revealed
//! with its Merkle proof, and wrong players are eliminated. A round where everyone is wrong is
//! void. The room ends with one survivor or at `rounds_max`; survivors split the pot evenly after
//! the fee. The house never adds to a room.
use anchor_lang::prelude::*;

use crate::constants::*;
use crate::error::BeaglyError;
use crate::state::*;

// ---- set_royale_settings ----

#[event]
pub struct RoyaleSettingsUpdated {
    pub params: RoyaleParams,
}

#[derive(Accounts)]
pub struct SetRoyaleSettings<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump,
        constraint = config.is_admin(&admin.key()) @ BeaglyError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
    #[account(init_if_needed, payer = admin, space = 8 + RoyaleSettings::INIT_SPACE,
        seeds = [ROYALE_SETTINGS_SEED], bump)]
    pub royale_settings: Box<Account<'info, RoyaleSettings>>,
    pub system_program: Program<'info, System>,
}

/// Admin: sets pick time, reveal time, rounds, allowed entries, max players, fee and the
/// registration window. Rooms already created keep the rules they copied.
pub fn set_royale_settings_handler(
    ctx: Context<SetRoyaleSettings>,
    params: RoyaleParams,
) -> Result<()> {
    params.validate()?;
    let s = &mut ctx.accounts.royale_settings;
    s.params = params;
    s.bump = ctx.bumps.royale_settings;
    emit!(RoyaleSettingsUpdated { params });
    Ok(())
}
