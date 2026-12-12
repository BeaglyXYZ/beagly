pub mod constants;
pub mod error;
pub mod hashing;
pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use instructions::*;
pub use state::*;

declare_id!("96yLSsnGEEKHzgQs7AqXQDheepvXo6m36ghEWKTSZiDm");

#[program]
pub mod beagly {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>) -> Result<()> {
        initialize::handler(ctx)
    }
}
