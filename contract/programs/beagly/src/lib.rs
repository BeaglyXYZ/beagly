//! Beagly: a RUG/RUN prediction game on real Solana tokens.
//! Design: docs/design/game-modes.md. Hash scheme: src/hashing.rs.
pub mod constants;
pub mod error;
pub mod hashing;
pub mod instructions;
pub mod state;
pub mod transfer;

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
        init_config_handler(ctx, relayer, params)
    }

    pub fn add_admin(ctx: Context<AuthorityOnly>, admin: Pubkey) -> Result<()> {
        add_admin_handler(ctx, admin)
    }

    pub fn remove_admin(ctx: Context<AuthorityOnly>, admin: Pubkey) -> Result<()> {
        remove_admin_handler(ctx, admin)
    }

    pub fn set_relayer(ctx: Context<AuthorityOnly>, relayer: Pubkey) -> Result<()> {
        set_relayer_handler(ctx, relayer)
    }

    pub fn transfer_authority(ctx: Context<AuthorityOnly>, new_authority: Pubkey) -> Result<()> {
        transfer_authority_handler(ctx, new_authority)
    }

    pub fn update_config(ctx: Context<UpdateConfig>, params: ConfigParams) -> Result<()> {
        update_config_handler(ctx, params)
    }

    pub fn set_pause(ctx: Context<AdminOnly>, paused: u8) -> Result<()> {
        set_pause_handler(ctx, paused)
    }

    // ---- Card sets ----

    pub fn publish_card_set(ctx: Context<PublishCardSet>, args: PublishCardSetArgs) -> Result<()> {
        publish_card_set_handler(ctx, args)
    }

    /// Config authority: changes a Quick set's fixed stake for deals requested from now on.
    pub fn set_card_set_stake(ctx: Context<SetCardSetStake>, stake: u64) -> Result<()> {
        set_card_set_stake_handler(ctx, stake)
    }

    // ---- Practice ----

    /// Proves a Practice card's outcome against its set root. Practice cards are reusable.
    pub fn reveal_card(
        ctx: Context<RevealCard>,
        leaf_index: u32,
        outcome: u8,
        meta_hash: [u8; 32],
        salt: [u8; 32],
        proof: Vec<[u8; 32]>,
    ) -> Result<()> {
        reveal_card_handler(ctx, leaf_index, outcome, meta_hash, salt, proof)
    }

    // ---- Player account and session key ----

    /// Moves tokens into the program and credits the internal balance. Creates the player
    /// account on first use (rent paid by `payer`, usually the relayer).
    pub fn deposit(ctx: Context<Deposit>, amount: u64) -> Result<()> {
        deposit_handler(ctx, amount)
    }

    /// Registers a browser session key that may only place predictions.
    pub fn set_session(
        ctx: Context<OwnerOnly>,
        session_key: Pubkey,
        expiry: i64,
        limit: u64,
    ) -> Result<()> {
        set_session_handler(ctx, session_key, expiry, limit)
    }

    pub fn revoke_session(ctx: Context<OwnerOnly>) -> Result<()> {
        revoke_session_handler(ctx)
    }

    /// Main wallet only.
    pub fn withdraw(ctx: Context<Withdraw>, amount: u64) -> Result<()> {
        withdraw_handler(ctx, amount)
    }

    pub fn close_player_account(ctx: Context<ClosePlayerAccount>) -> Result<()> {
        close_player_account_handler(ctx)
    }

    // ---- Quick ----

    /// Admin moves tokens into the house vault.
    pub fn fund_house(ctx: Context<FundHouse>, amount: u64) -> Result<()> {
        fund_house_handler(ctx, amount)
    }

    /// Authority takes out free house balance (never the reserved part).
    pub fn withdraw_house(ctx: Context<WithdrawHouse>, amount: u64) -> Result<()> {
        withdraw_house_handler(ctx, amount)
    }

    /// Requests a deal of `count` (1..=MAX_DEAL_SIZE) Quick cards (owner or session key);
    /// `quick_draw` deals it.
    pub fn quick_request_deal(ctx: Context<QuickDealRequest>, count: u8) -> Result<()> {
        quick_request_deal_handler(ctx, count)
    }

    /// Permissionless: draws the requested deal from SlotHashes.
    pub fn quick_draw(ctx: Context<QuickDraw>) -> Result<()> {
        quick_draw_handler(ctx)
    }

    /// Predicts RUG or RUN on one dealt card. The stake is the set's fixed stake (snapshotted in
    /// the deal), debited from the internal balance.
    pub fn quick_predict(ctx: Context<QuickPredict>, card_index: u8, side: u8) -> Result<()> {
        quick_predict_handler(ctx, card_index, side)
    }

    /// Permissionless: reveals a predicted card with its Merkle proof and settles it.
    pub fn quick_settle(
        ctx: Context<QuickResolve>,
        card_index: u8,
        outcome: u8,
        meta_hash: [u8; 32],
        salt: [u8; 32],
        proof: Vec<[u8; 32]>,
    ) -> Result<()> {
        quick_settle_handler(ctx, card_index, outcome, meta_hash, salt, proof)
    }

    /// Permissionless: pays a prediction as right when no reveal arrived in time.
    pub fn quick_claim_timeout(ctx: Context<QuickResolve>, card_index: u8) -> Result<()> {
        quick_claim_timeout_handler(ctx, card_index)
    }

    pub fn close_quick_deal(ctx: Context<CloseQuickDeal>) -> Result<()> {
        close_quick_deal_handler(ctx)
    }

    // ---- Battle Royale ----

    /// Admin: rules every new room copies.
    pub fn set_royale_settings(
        ctx: Context<SetRoyaleSettings>,
        params: RoyaleParams,
    ) -> Result<()> {
        set_royale_settings_handler(ctx, params)
    }

    /// Admin: schedules a room with a start time.
    pub fn schedule_room(
        ctx: Context<ScheduleRoom>,
        room_id: u64,
        entry: u64,
        start_ts: i64,
        private: bool,
    ) -> Result<()> {
        schedule_room_handler(ctx, room_id, entry, start_ts, private)
    }

    /// A player creates a private room (joins need the relayer's co-signature).
    pub fn create_private_room(
        ctx: Context<CreatePrivateRoom>,
        room_id: u64,
        entry: u64,
        start_ts: i64,
    ) -> Result<()> {
        create_private_room_handler(ctx, room_id, entry, start_ts)
    }

    /// Joins before the start time; the entry comes from the internal balance.
    pub fn join_room(ctx: Context<JoinRoom>) -> Result<()> {
        join_room_handler(ctx)
    }

    /// Permissionless: starts a room with at least 2 players and queues round 1's draw.
    pub fn start_room(ctx: Context<StartRoom>) -> Result<()> {
        start_room_handler(ctx)
    }

    /// Permissionless: draws the round's card from SlotHashes and opens the pick window.
    pub fn royale_draw(ctx: Context<RoyaleDraw>) -> Result<()> {
        royale_draw_handler(ctx)
    }

    /// Owner or session key: seals this round's pick.
    pub fn royale_commit(ctx: Context<RoyaleCommit>, commitment: [u8; 32]) -> Result<()> {
        royale_commit_handler(ctx, commitment)
    }

    /// Permissionless: opens a sealed pick.
    pub fn royale_reveal_pick(
        ctx: Context<RoyaleRevealPick>,
        index: u8,
        side: u8,
        salt: [u8; 32],
    ) -> Result<()> {
        royale_reveal_pick_handler(ctx, index, side, salt)
    }

    /// Permissionless: reveals the card, eliminates wrong players, finishes or queues the next round.
    pub fn royale_settle_round(
        ctx: Context<RoyaleSettleRound>,
        outcome: u8,
        meta_hash: [u8; 32],
        salt: [u8; 32],
        proof: Vec<[u8; 32]>,
    ) -> Result<()> {
        royale_settle_round_handler(ctx, outcome, meta_hash, salt, proof)
    }

    /// Permissionless: cancels an under-filled or stuck room; entries become refundable.
    pub fn cancel_room(ctx: Context<CancelRoom>) -> Result<()> {
        cancel_room_handler(ctx)
    }

    /// Permissionless: credits a player's share or refund.
    pub fn royale_claim(ctx: Context<RoyaleClaim>) -> Result<()> {
        royale_claim_handler(ctx)
    }

    pub fn close_room(ctx: Context<CloseRoom>) -> Result<()> {
        close_room_handler(ctx)
    }
}
