//! Battle Royale: players against each other, elimination per round. Each round one card is
//! drawn from SlotHashes, picks are sealed (sha256 commitment) then revealed, the card is revealed
//! with its Merkle proof, and wrong players are eliminated. A round where everyone is wrong is
//! void. The room ends with one survivor or at `rounds_max`; survivors split the pot evenly after
//! the fee. The house never adds to a room.
use anchor_lang::prelude::*;
use anchor_spl::token_interface::{Mint, TokenAccount, TokenInterface};

use crate::constants::*;
use crate::error::BeaglyError;
use crate::hashing;
use crate::state::*;
use crate::transfer::transfer_from_program;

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
/// registration window. Rooms already created keep the rules they copied, the fee is capped at
/// `MAX_FEE_BPS` and goes to the house, and the house never pays into a room, so an admin cannot
/// move house funds or change the terms of a room a player already joined.
pub fn set_royale_settings_handler(
    ctx: Context<SetRoyaleSettings>,
    params: RoyaleParams,
) -> Result<()> {
    params.validate()?;
    let s = &mut ctx.accounts.royale_settings;
    // Created by this call (init_if_needed zeroes the data): stamp the layout version once.
    if s.version == 0 {
        s.version = RoyaleSettings::VERSION;
    }
    s.params = params;
    s.bump = ctx.bumps.royale_settings;
    emit!(RoyaleSettingsUpdated { params });
    Ok(())
}

// ---- schedule_room ----

#[event]
pub struct RoomCreated {
    pub room_id: u64,
    pub creator: Pubkey,
    pub private: bool,
    pub card_set: Pubkey,
    pub entry: u64,
    pub start_ts: i64,
}

#[allow(clippy::too_many_arguments)]
fn init_room(
    room: &mut Room,
    room_id: u64,
    creator: Pubkey,
    private: bool,
    card_set: &CardSet,
    card_set_key: Pubkey,
    params: &RoyaleParams,
    entry: u64,
    start_ts: i64,
    rent_payer: Pubkey,
    bump: u8,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(params.entry_allowed(entry), BeaglyError::EntryNotAllowed);
    let earliest = now
        .checked_add(params.min_lead_secs)
        .ok_or(BeaglyError::MathOverflow)?;
    let latest = now
        .checked_add(params.max_lead_secs)
        .ok_or(BeaglyError::MathOverflow)?;
    require!(
        start_ts >= earliest && start_ts <= latest,
        BeaglyError::InvalidStartTime
    );
    require!(card_set.remaining() > 0, BeaglyError::CardsExhausted);
    room.version = Room::VERSION;
    room.room_id = room_id;
    room.creator = creator;
    room.private = private;
    room.card_set = card_set_key;
    room.entry = entry;
    room.fee_bps = params.fee_bps;
    room.max_players = params.max_players;
    room.rounds_max = params.rounds_max;
    room.pick_time_secs = params.pick_time_secs;
    room.reveal_time_secs = params.reveal_time_secs;
    room.stuck_timeout_secs = params.stuck_timeout_secs;
    room.start_ts = start_ts;
    room.status = RoomStatus::Open;
    room.deadline = start_ts
        .checked_add(params.stuck_timeout_secs)
        .ok_or(BeaglyError::MathOverflow)?;
    room.rent_payer = rent_payer;
    room.bump = bump;
    emit!(RoomCreated {
        room_id,
        creator,
        private,
        card_set: card_set_key,
        entry,
        start_ts,
    });
    Ok(())
}

#[derive(Accounts)]
#[instruction(room_id: u64)]
pub struct ScheduleRoom<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump,
        constraint = config.is_admin(&admin.key()) @ BeaglyError::Unauthorized)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [ROYALE_SETTINGS_SEED], bump = royale_settings.bump)]
    pub royale_settings: Box<Account<'info, RoyaleSettings>>,
    #[account(seeds = [CARD_SET_SEED, card_set.set_id.to_le_bytes().as_ref()], bump = card_set.bump,
        constraint = card_set.kind == CardSetKind::Royale @ BeaglyError::WrongCardSetKind)]
    pub card_set: Box<Account<'info, CardSet>>,
    #[account(init, payer = admin, space = 8 + Room::INIT_SPACE,
        seeds = [ROOM_SEED, room_id.to_le_bytes().as_ref()], bump)]
    pub room: Box<Account<'info, Room>>,
    pub system_program: Program<'info, System>,
}

/// Admin: a scheduled room (public, or private with a code checked by the backend). Its id is
/// below `PRIVATE_ROOM_ID_MIN`.
pub fn schedule_room_handler(
    ctx: Context<ScheduleRoom>,
    room_id: u64,
    entry: u64,
    start_ts: i64,
    private: bool,
) -> Result<()> {
    ctx.accounts.config.require_not_paused(PAUSE_ROYALE)?;
    require!(room_id < PRIVATE_ROOM_ID_MIN, BeaglyError::RoomIdOutOfRange);
    let a = ctx.accounts;
    init_room(
        &mut a.room,
        room_id,
        a.admin.key(),
        private,
        &a.card_set,
        a.card_set.key(),
        &a.royale_settings.params,
        entry,
        start_ts,
        a.admin.key(),
        ctx.bumps.room,
    )
}

// ---- create_private_room ----

#[derive(Accounts)]
#[instruction(room_id: u64)]
pub struct CreatePrivateRoom<'info> {
    /// The player's owner wallet or session key.
    pub signer: Signer<'info>,
    /// Pays the room's rent (the relayer).
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(seeds = [ROYALE_SETTINGS_SEED], bump = royale_settings.bump)]
    pub royale_settings: Box<Account<'info, RoyaleSettings>>,
    #[account(seeds = [PLAYER_SEED, player_account.owner.as_ref()], bump = player_account.bump)]
    pub player_account: Box<Account<'info, PlayerAccount>>,
    #[account(seeds = [CARD_SET_SEED, card_set.set_id.to_le_bytes().as_ref()], bump = card_set.bump,
        constraint = card_set.kind == CardSetKind::Royale @ BeaglyError::WrongCardSetKind)]
    pub card_set: Box<Account<'info, CardSet>>,
    #[account(init, payer = payer, space = 8 + Room::INIT_SPACE,
        seeds = [ROOM_SEED, room_id.to_le_bytes().as_ref()], bump)]
    pub room: Box<Account<'info, Room>>,
    pub system_program: Program<'info, System>,
}

/// A player creates a private room; it still follows `RoyaleSettings`. Its id is at or above
/// `PRIVATE_ROOM_ID_MIN`, so it can never take the id of a scheduled room.
pub fn create_private_room_handler(
    ctx: Context<CreatePrivateRoom>,
    room_id: u64,
    entry: u64,
    start_ts: i64,
) -> Result<()> {
    ctx.accounts.config.require_not_paused(PAUSE_ROYALE)?;
    require!(
        room_id >= PRIVATE_ROOM_ID_MIN,
        BeaglyError::RoomIdOutOfRange
    );
    let now = Clock::get()?.unix_timestamp;
    let a = ctx.accounts;
    a.player_account.check_signer(&a.signer.key(), now)?;
    init_room(
        &mut a.room,
        room_id,
        a.player_account.owner,
        true,
        &a.card_set,
        a.card_set.key(),
        &a.royale_settings.params,
        entry,
        start_ts,
        a.payer.key(),
        ctx.bumps.room,
    )
}

// ---- join_room ----

#[event]
pub struct RoomJoined {
    pub room_id: u64,
    pub player_account: Pubkey,
    pub index: u8,
}

#[derive(Accounts)]
pub struct JoinRoom<'info> {
    /// The player's owner wallet or session key.
    pub signer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [PLAYER_SEED, player_account.owner.as_ref()], bump = player_account.bump)]
    pub player_account: Box<Account<'info, PlayerAccount>>,
    #[account(mut, seeds = [ROOM_SEED, room.room_id.to_le_bytes().as_ref()], bump = room.bump)]
    pub room: Box<Account<'info, Room>>,
    /// Private rooms: the relayer, after it checked the room code.
    pub cosigner: Option<Signer<'info>>,
}

/// Joins before the start time; the entry is debited from the internal balance.
pub fn join_room_handler(ctx: Context<JoinRoom>) -> Result<()> {
    ctx.accounts.config.require_not_paused(PAUSE_ROYALE)?;
    let now = Clock::get()?.unix_timestamp;
    let room = &mut ctx.accounts.room;
    require!(
        room.status == RoomStatus::Open,
        BeaglyError::WrongRoomStatus
    );
    require!(now < room.start_ts, BeaglyError::RegistrationClosed);
    if room.private {
        let ok = ctx
            .accounts
            .cosigner
            .as_ref()
            .is_some_and(|c| c.key() == ctx.accounts.config.relayer);
        require!(ok, BeaglyError::CosignerRequired);
    }
    let key = ctx.accounts.player_account.key();
    require!(room.index_of(&key).is_none(), BeaglyError::AlreadyJoined);
    require!(room.player_count < room.max_players, BeaglyError::RoomFull);
    let p = &mut ctx.accounts.player_account;
    p.authorize_prediction(&ctx.accounts.signer.key(), room.entry, now)?;
    p.debit(room.entry)?;
    p.open_rooms = p
        .open_rooms
        .checked_add(1)
        .ok_or(BeaglyError::MathOverflow)?;
    let i = room.player_count;
    room.players[i as usize] = key;
    room.player_count += 1;
    room.pot = room
        .pot
        .checked_add(room.entry)
        .ok_or(BeaglyError::MathOverflow)?;
    emit!(RoomJoined {
        room_id: room.room_id,
        player_account: key,
        index: i,
    });
    Ok(())
}

// ---- start_room ----

#[event]
pub struct RoundAwaitingDraw {
    pub room_id: u64,
    pub round: u8,
    pub draw_id: u64,
    pub seed_slot: u64,
}

#[derive(Accounts)]
pub struct StartRoom<'info> {
    #[account(mut, seeds = [ROOM_SEED, room.room_id.to_le_bytes().as_ref()], bump = room.bump, has_one = card_set)]
    pub room: Box<Account<'info, Room>>,
    #[account(mut)]
    pub card_set: Box<Account<'info, CardSet>>,
}

/// Queues the next round's draw: the card comes from the hash of the next slot.
fn queue_draw(room: &mut Room, set: &mut CardSet, now: i64) -> Result<()> {
    room.status = RoomStatus::AwaitingDraw;
    room.draw_id = set.next_draw_id()?;
    room.seed_slot = Clock::get()?
        .slot
        .checked_add(1)
        .ok_or(BeaglyError::MathOverflow)?;
    room.deadline = now
        .checked_add(room.stuck_timeout_secs)
        .ok_or(BeaglyError::MathOverflow)?;
    emit!(RoundAwaitingDraw {
        room_id: room.room_id,
        round: room.round,
        draw_id: room.draw_id,
        seed_slot: room.seed_slot,
    });
    Ok(())
}

/// Permissionless, from the start time, with at least 2 players.
pub fn start_room_handler(ctx: Context<StartRoom>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let room = &mut ctx.accounts.room;
    require!(
        room.status == RoomStatus::Open,
        BeaglyError::WrongRoomStatus
    );
    require!(now >= room.start_ts, BeaglyError::RoundNotReady);
    require!(room.player_count >= 2, BeaglyError::NotEnoughPlayers);
    room.alive = room.all_players();
    queue_draw(room, &mut ctx.accounts.card_set, now)
}

// ---- royale_draw ----

#[event]
pub struct RoundCardDrawn {
    pub room_id: u64,
    pub round: u8,
    pub card: u32,
    pub seed: [u8; 32],
    pub pick_deadline: i64,
    pub reveal_deadline: i64,
}

#[derive(Accounts)]
pub struct RoyaleDraw<'info> {
    #[account(mut, seeds = [ROOM_SEED, room.room_id.to_le_bytes().as_ref()], bump = room.bump, has_one = card_set)]
    pub room: Box<Account<'info, Room>>,
    #[account(mut)]
    pub card_set: Box<Account<'info, CardSet>>,
    /// CHECK: the SlotHashes sysvar, read by address.
    #[account(address = SLOT_HASHES_ID)]
    pub slot_hashes: UncheckedAccount<'info>,
}

/// Permissionless crank: draws this round's card and opens the pick window.
pub fn royale_draw_handler(ctx: Context<RoyaleDraw>) -> Result<()> {
    let clock = Clock::get()?;
    let room = &mut ctx.accounts.room;
    require!(
        room.status == RoomStatus::AwaitingDraw,
        BeaglyError::WrongRoomStatus
    );
    require!(clock.slot > room.seed_slot, BeaglyError::SeedSlotNotReached);
    let slot_hash = find_slot_hash(&ctx.accounts.slot_hashes.try_borrow_data()?, room.seed_slot)?;
    let set = &mut ctx.accounts.card_set;
    let seed = hashing::draw_seed(room.draw_id, room.seed_slot, &slot_hash, &set.merkle_root);
    room.card = set.draw_unused(hashing::draw_rand(&seed, 0))?;
    room.status = RoomStatus::Picking;
    room.pick_deadline = clock
        .unix_timestamp
        .checked_add(room.pick_time_secs)
        .ok_or(BeaglyError::MathOverflow)?;
    room.reveal_deadline = room
        .pick_deadline
        .checked_add(room.reveal_time_secs)
        .ok_or(BeaglyError::MathOverflow)?;
    room.deadline = room
        .reveal_deadline
        .checked_add(room.stuck_timeout_secs)
        .ok_or(BeaglyError::MathOverflow)?;
    room.commits = [[0u8; 32]; MAX_ROOM_PLAYERS];
    room.committed = 0;
    room.revealed = 0;
    room.picks = 0;
    emit!(RoundCardDrawn {
        room_id: room.room_id,
        round: room.round,
        card: room.card,
        seed,
        pick_deadline: room.pick_deadline,
        reveal_deadline: room.reveal_deadline,
    });
    Ok(())
}

// ---- royale_commit ----

#[derive(Accounts)]
pub struct RoyaleCommit<'info> {
    /// The player's owner wallet or session key.
    pub signer: Signer<'info>,
    #[account(seeds = [PLAYER_SEED, player_account.owner.as_ref()], bump = player_account.bump)]
    pub player_account: Box<Account<'info, PlayerAccount>>,
    #[account(mut, seeds = [ROOM_SEED, room.room_id.to_le_bytes().as_ref()], bump = room.bump)]
    pub room: Box<Account<'info, Room>>,
}

/// Seals a pick: `commitment = picks_hash(room.draw_id, player_account, side, salt)`.
pub fn royale_commit_handler(ctx: Context<RoyaleCommit>, commitment: [u8; 32]) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let room = &mut ctx.accounts.room;
    require!(
        room.status == RoomStatus::Picking,
        BeaglyError::WrongRoomStatus
    );
    require!(now < room.pick_deadline, BeaglyError::PickWindowClosed);
    let i = room
        .index_of(&ctx.accounts.player_account.key())
        .ok_or(BeaglyError::PlayerNotInRoom)?;
    require!(room.alive & (1 << i) != 0, BeaglyError::PlayerNotInRoom);
    require!(
        room.committed & (1 << i) == 0,
        BeaglyError::AlreadyCommitted
    );
    ctx.accounts
        .player_account
        .check_signer(&ctx.accounts.signer.key(), now)?;
    room.commits[i] = commitment;
    room.committed |= 1 << i;
    Ok(())
}

// ---- royale_reveal_pick ----

#[event]
pub struct PickRevealed {
    pub room_id: u64,
    pub round: u8,
    pub index: u8,
    pub side: u8,
}

#[derive(Accounts)]
pub struct RoyaleRevealPick<'info> {
    #[account(mut, seeds = [ROOM_SEED, room.room_id.to_le_bytes().as_ref()], bump = room.bump)]
    pub room: Box<Account<'info, Room>>,
}

/// Permissionless (the player, or the relayer holding the salt): opens a sealed pick once the
/// pick window closed or every alive player committed.
pub fn royale_reveal_pick_handler(
    ctx: Context<RoyaleRevealPick>,
    index: u8,
    side: u8,
    salt: [u8; 32],
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let room = &mut ctx.accounts.room;
    require!(
        room.status == RoomStatus::Picking,
        BeaglyError::WrongRoomStatus
    );
    let i = index as usize;
    require!(i < room.player_count as usize, BeaglyError::PlayerNotInRoom);
    require!(room.committed & (1 << i) != 0, BeaglyError::NotCommitted);
    require!(room.revealed & (1 << i) == 0, BeaglyError::AlreadyRevealed);
    let all_in = room.committed & room.alive == room.alive;
    require!(
        (now >= room.pick_deadline || all_in) && now < room.reveal_deadline,
        BeaglyError::RevealNotOpen
    );
    require!(side <= SIDE_RUG, BeaglyError::InvalidOutcome);
    let h = hashing::picks_hash(
        room.draw_id,
        &room.players[i].to_bytes(),
        side as u16,
        &salt,
    );
    require!(h == room.commits[i], BeaglyError::PickHashMismatch);
    room.revealed |= 1 << i;
    if side == SIDE_RUG {
        room.picks |= 1 << i;
    }
    emit!(PickRevealed {
        room_id: room.room_id,
        round: room.round,
        index,
        side,
    });
    Ok(())
}

// ---- royale_settle_round ----

#[event]
pub struct RoundSettled {
    pub room_id: u64,
    pub round: u8,
    pub card: u32,
    pub outcome: u8,
    pub meta_hash: [u8; 32],
    /// Alive players who were right this round.
    pub right: u16,
    /// True when nobody was right: nobody is eliminated.
    pub void: bool,
    pub alive: u16,
}

#[event]
pub struct RoomFinished {
    pub room_id: u64,
    pub survivors: u16,
    pub share: u64,
    pub to_house: u64,
}

#[derive(Accounts)]
pub struct RoyaleSettleRound<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump, has_one = mint, has_one = pool_token, has_one = house_token)]
    pub config: Box<Account<'info, Config>>,
    #[account(mut, seeds = [HOUSE_SEED], bump = house.bump)]
    pub house: Box<Account<'info, HouseVault>>,
    #[account(mut, seeds = [ROOM_SEED, room.room_id.to_le_bytes().as_ref()], bump = room.bump, has_one = card_set)]
    pub room: Box<Account<'info, Room>>,
    #[account(mut)]
    pub card_set: Box<Account<'info, CardSet>>,
    pub mint: Box<InterfaceAccount<'info, Mint>>,
    #[account(mut)]
    pub pool_token: Box<InterfaceAccount<'info, TokenAccount>>,
    #[account(mut)]
    pub house_token: Box<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
}

/// Permissionless: reveals the round's card and eliminates wrong players. A player who did not
/// commit or did not reveal counts as wrong.
pub fn royale_settle_round_handler(
    ctx: Context<RoyaleSettleRound>,
    outcome: u8,
    meta_hash: [u8; 32],
    salt: [u8; 32],
    proof: Vec<[u8; 32]>,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let a = ctx.accounts;
    let room = &mut a.room;
    require!(
        room.status == RoomStatus::Picking,
        BeaglyError::WrongRoomStatus
    );
    let alive = room.alive;
    let all_committed = room.committed & alive == alive;
    let all_revealed = room.revealed & alive == room.committed & alive;
    require!(
        now >= room.reveal_deadline
            || ((now >= room.pick_deadline || all_committed) && all_revealed),
        BeaglyError::RoundNotReady
    );
    a.card_set
        .verify_leaf(room.card, outcome, &meta_hash, &salt, &proof)?;
    let rug_pickers = room.picks;
    let right_side = if outcome == SIDE_RUG {
        rug_pickers
    } else {
        !rug_pickers
    };
    let right = alive & room.revealed & right_side;
    let void = right == 0;
    if !void {
        room.alive = right;
    }
    room.round += 1;
    emit!(RoundSettled {
        room_id: room.room_id,
        round: room.round - 1,
        card: room.card,
        outcome,
        meta_hash,
        right,
        void,
        alive: room.alive,
    });
    let survivors = room.alive.count_ones();
    if survivors == 1 || room.round >= room.rounds_max {
        let (share, to_house) = royale_split(room.pot, room.fee_bps, survivors)?;
        room.share = share;
        room.fee = to_house;
        room.status = RoomStatus::Finished;
        transfer_from_program(
            &a.token_program,
            &a.pool_token,
            &a.house_token,
            &a.mint,
            a.config.to_account_info(),
            a.config.bump,
            to_house,
        )?;
        let h = &mut a.house;
        h.total_fees = h
            .total_fees
            .checked_add(to_house)
            .ok_or(BeaglyError::MathOverflow)?;
        emit!(RoomFinished {
            room_id: room.room_id,
            survivors: room.alive,
            share,
            to_house,
        });
        Ok(())
    } else {
        queue_draw(room, &mut a.card_set, now)
    }
}

// ---- cancel_room ----

#[event]
pub struct RoomCancelled {
    pub room_id: u64,
}

#[derive(Accounts)]
pub struct CancelRoom<'info> {
    #[account(mut, seeds = [ROOM_SEED, room.room_id.to_le_bytes().as_ref()], bump = room.bump)]
    pub room: Box<Account<'info, Room>>,
}

/// Permissionless: a room with fewer than 2 players at its start time, or a started room stuck
/// past its deadline, is cancelled and every entry becomes refundable.
pub fn cancel_room_handler(ctx: Context<CancelRoom>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let room = &mut ctx.accounts.room;
    let under_filled =
        room.status == RoomStatus::Open && now >= room.start_ts && room.player_count < 2;
    let stuck = matches!(room.status, RoomStatus::AwaitingDraw | RoomStatus::Picking)
        && now >= room.deadline;
    // An open room nobody starts in time is stuck too.
    let never_started = room.status == RoomStatus::Open && now >= room.deadline;
    require!(
        under_filled || stuck || never_started,
        BeaglyError::CannotCancel
    );
    room.status = RoomStatus::Cancelled;
    emit!(RoomCancelled {
        room_id: room.room_id,
    });
    Ok(())
}

// ---- royale_claim ----

#[event]
pub struct RoomClaimed {
    pub room_id: u64,
    pub player_account: Pubkey,
    pub amount: u64,
}

#[derive(Accounts)]
pub struct RoyaleClaim<'info> {
    #[account(mut, seeds = [ROOM_SEED, room.room_id.to_le_bytes().as_ref()], bump = room.bump)]
    pub room: Box<Account<'info, Room>>,
    #[account(mut, seeds = [PLAYER_SEED, player_account.owner.as_ref()], bump = player_account.bump)]
    pub player_account: Box<Account<'info, PlayerAccount>>,
}

/// Permissionless: credits a player's share (finished) or entry (cancelled) to their balance.
pub fn royale_claim_handler(ctx: Context<RoyaleClaim>) -> Result<()> {
    let room = &mut ctx.accounts.room;
    let i = room
        .index_of(&ctx.accounts.player_account.key())
        .ok_or(BeaglyError::PlayerNotInRoom)?;
    require!(room.claimed & (1 << i) == 0, BeaglyError::AlreadyClaimed);
    let amount = match room.status {
        RoomStatus::Finished if room.alive & (1 << i) != 0 => room.share,
        RoomStatus::Finished => 0,
        RoomStatus::Cancelled => room.entry,
        _ => return err!(BeaglyError::WrongRoomStatus),
    };
    room.claimed |= 1 << i;
    let p = &mut ctx.accounts.player_account;
    p.credit(amount)?;
    p.open_rooms = p.open_rooms.saturating_sub(1);
    emit!(RoomClaimed {
        room_id: room.room_id,
        player_account: p.key(),
        amount,
    });
    Ok(())
}

// ---- close_room ----

#[derive(Accounts)]
pub struct CloseRoom<'info> {
    #[account(mut, seeds = [ROOM_SEED, room.room_id.to_le_bytes().as_ref()], bump = room.bump,
        has_one = rent_payer, close = rent_payer)]
    pub room: Box<Account<'info, Room>>,
    /// CHECK: receives the room's rent; must match `room.rent_payer`.
    #[account(mut)]
    pub rent_payer: UncheckedAccount<'info>,
}

/// Permissionless once the room ended and every player claimed.
pub fn close_room_handler(ctx: Context<CloseRoom>) -> Result<()> {
    let room = &ctx.accounts.room;
    require!(
        matches!(room.status, RoomStatus::Finished | RoomStatus::Cancelled)
            && room.claimed == room.all_players(),
        BeaglyError::RoomNotClosable
    );
    Ok(())
}
