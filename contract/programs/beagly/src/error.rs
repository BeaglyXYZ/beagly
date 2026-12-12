use anchor_lang::prelude::*;

#[error_code]
pub enum BeaglyError {
    #[msg("Signer is not authorized for this action")]
    Unauthorized,
    #[msg("This mode is paused")]
    Paused,
    #[msg("Invalid configuration parameter")]
    InvalidParams,
    #[msg("Admin list is full")]
    AdminListFull,
    #[msg("Wallet is already an admin")]
    AlreadyAdmin,
    #[msg("Wallet is not an admin")]
    NotAdmin,
    #[msg("Math overflow")]
    MathOverflow,
}
