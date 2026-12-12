use anchor_lang::prelude::*;

#[error_code]
pub enum BeaglyError {
    #[msg("Signer is not authorized for this action")]
    Unauthorized,
    #[msg("Program is paused")]
    Paused,
    #[msg("Fee too high")]
    FeeTooHigh,
    #[msg("Invalid candidate set parameters")]
    InvalidCandidateSet,
    #[msg("Invalid round parameters")]
    InvalidRoundParams,
    #[msg("Round is not in the expected status")]
    WrongRoundStatus,
    #[msg("Seed slot has not been produced yet")]
    SeedSlotNotReached,
    #[msg("Seed slot is no longer in SlotHashes; cancel the round")]
    SeedSlotExpired,
    #[msg("SlotHashes sysvar data malformed")]
    BadSlotHashes,
    #[msg("No unused candidate left in bucket")]
    BucketExhausted,
    #[msg("Picks are not open")]
    PicksClosed,
    #[msg("Picks mask has bits beyond card_count")]
    InvalidPicksMask,
    #[msg("Pick type does not match round (sealed vs plain)")]
    PickTypeMismatch,
    #[msg("Practice rounds take no on-chain picks")]
    PracticeNoPicks,
    #[msg("Token accounts required for a staked round")]
    MissingTokenAccounts,
    #[msg("Pick reveal window is not open")]
    PickRevealWindowClosed,
    #[msg("Picks already revealed")]
    PicksAlreadyRevealed,
    #[msg("Picks hash mismatch")]
    PicksHashMismatch,
    #[msg("Round has not closed yet")]
    RoundNotClosed,
    #[msg("Sealed picks still pending reveal")]
    PickRevealPending,
    #[msg("Card index out of range")]
    InvalidCardIndex,
    #[msg("Card already revealed")]
    CardAlreadyRevealed,
    #[msg("Outcome must be 0 (RUG) or 1 (RUN)")]
    InvalidOutcome,
    #[msg("Merkle proof length must equal set depth")]
    InvalidProofLength,
    #[msg("Commitment mismatch: revealed card does not match committed root")]
    CommitmentMismatch,
    #[msg("Round cannot be cancelled yet")]
    CannotCancelYet,
    #[msg("Round not claimable")]
    NotClaimable,
    #[msg("Math overflow")]
    MathOverflow,
}
