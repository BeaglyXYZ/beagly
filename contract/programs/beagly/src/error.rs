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
    #[msg("Invalid card set parameters")]
    InvalidCardSet,
    #[msg("Card set is of the wrong kind for this instruction")]
    WrongCardSetKind,
    #[msg("No unused card left in this set")]
    CardsExhausted,
    #[msg("Outcome must be 0 (RUN) or 1 (RUG)")]
    InvalidOutcome,
    #[msg("Card index out of range")]
    InvalidCardIndex,
    #[msg("Merkle proof length must equal the set depth")]
    InvalidProofLength,
    #[msg("Revealed card does not match the committed root")]
    CommitmentMismatch,
    #[msg("SlotHashes sysvar data malformed")]
    BadSlotHashes,
    #[msg("Seed slot has not been produced yet")]
    SeedSlotNotReached,
    #[msg("Seed slot is no longer in SlotHashes")]
    SeedSlotExpired,
    #[msg("Not enough internal balance")]
    InsufficientBalance,
    #[msg("Session key has expired")]
    SessionExpired,
    #[msg("Session key spending limit reached")]
    SessionLimitExceeded,
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Invalid session parameters")]
    InvalidSession,
    #[msg("Player account still has a balance, open deals or open rooms")]
    PlayerAccountInUse,
    #[msg("House vault does not hold that much free balance")]
    InsufficientHouseFunds,
    #[msg("Deal is not in the expected status")]
    WrongDealStatus,
    #[msg("Quick deal expired; its unpredicted cards are skipped")]
    DealExpired,
    #[msg("Card already has a prediction")]
    AlreadyPredicted,
    #[msg("Daily Quick limit reached")]
    DailyLimitExceeded,
    #[msg("Prediction exceeds the house liability cap")]
    LiabilityCapExceeded,
    #[msg("Card has no prediction")]
    NotPredicted,
    #[msg("Prediction already settled")]
    AlreadySettled,
    #[msg("Reveal timeout not reached yet")]
    RevealTimeoutNotReached,
    #[msg("Deal still has unsettled predictions or can still be drawn")]
    DealNotClosable,
    #[msg("Entry amount is not allowed by the Battle Royale settings")]
    EntryNotAllowed,
    #[msg("Start time is outside the registration window")]
    InvalidStartTime,
    #[msg("Room is not in the expected status")]
    WrongRoomStatus,
    #[msg("Registration for this room has closed")]
    RegistrationClosed,
    #[msg("Private room: the relayer must co-sign the join")]
    CosignerRequired,
    #[msg("Player already joined this room")]
    AlreadyJoined,
    #[msg("Room is full")]
    RoomFull,
    #[msg("A room needs at least 2 players to start")]
    NotEnoughPlayers,
    #[msg("Round is not ready for this step yet")]
    RoundNotReady,
    #[msg("Pick window has closed")]
    PickWindowClosed,
    #[msg("Player is not an alive member of this room")]
    PlayerNotInRoom,
    #[msg("Pick already committed this round")]
    AlreadyCommitted,
    #[msg("No committed pick to reveal")]
    NotCommitted,
    #[msg("Pick already revealed")]
    AlreadyRevealed,
    #[msg("Pick reveal window is not open")]
    RevealNotOpen,
    #[msg("Revealed pick does not match its commitment")]
    PickHashMismatch,
    #[msg("Room cannot be cancelled")]
    CannotCancel,
    #[msg("Already claimed")]
    AlreadyClaimed,
    #[msg("Room has not ended or not every player has claimed")]
    RoomNotClosable,
    #[msg("Room id is outside the range for this kind of room")]
    RoomIdOutOfRange,
}
