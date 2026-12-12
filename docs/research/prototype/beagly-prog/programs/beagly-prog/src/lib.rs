pub mod error;
pub mod hashing;
pub mod state;

use anchor_lang::prelude::*;
use anchor_spl::token_interface::{
    self, CloseAccount, Mint, TokenAccount, TokenInterface, TransferChecked,
};

pub use error::BeaglyError;
pub use state::*;

declare_id!("2iU7VXk939T8oWdYNpp6d8fXbWvY8qgCsKLx9hHEWqCS");

pub const SLOT_HASHES_ID: Pubkey = pubkey!("SysvarS1otHashes111111111111111111111111111");

#[event]
pub struct RoundCreated { pub round_id: u64, pub kind: RoundKind, pub seed_slot: u64 }
#[event]
pub struct RoundDrawn { pub round_id: u64, pub seed: [u8; 32], pub card_indices: [u32; MAX_CARDS] }
#[event]
pub struct PicksSubmitted { pub round_id: u64, pub player: Pubkey, pub sealed: bool, pub picks_mask: u16 }
#[event]
pub struct PicksRevealed { pub round_id: u64, pub player: Pubkey, pub picks_mask: u16 }
#[event]
pub struct CardRevealed { pub round_id: u64, pub card_index: u8, pub leaf_index: u32, pub outcome: u8, pub meta_hash: [u8; 32] }
#[event]
pub struct RoundSettled { pub round_id: u64, pub outcomes_mask: u16, pub fee_amount: u64 }
#[event]
pub struct RoundCancelled { pub round_id: u64 }
#[event]
pub struct EntryClaimed { pub round_id: u64, pub player: Pubkey, pub correct: u8, pub payout: u64 }

#[program]
pub mod beagly_prog {
    use super::*;

    pub fn init_config(ctx: Context<InitConfig>, round_authority: Pubkey, treasury: Pubkey, fee_bps: u16) -> Result<()> {
        require!(fee_bps <= MAX_FEE_BPS, BeaglyError::FeeTooHigh);
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.round_authority = round_authority;
        c.treasury = treasury;
        c.fee_bps = fee_bps;
        c.status = ProgramStatus::Active;
        c.bump = ctx.bumps.config;
        Ok(())
    }

    pub fn authority_publish_candidates(
        ctx: Context<PublishCandidates>,
        set_id: u32,
        kind: SetKind,
        merkle_root: [u8; 32],
        leaf_count: u32,
        depth: u8,
    ) -> Result<()> {
        require!(leaf_count > 0 && leaf_count <= MAX_LEAVES && depth <= MAX_DEPTH, BeaglyError::InvalidCandidateSet);
        require!((1u64 << depth) >= leaf_count as u64, BeaglyError::InvalidCandidateSet);
        let s = &mut ctx.accounts.candidate_set;
        s.set_id = set_id;
        s.kind = kind;
        s.merkle_root = merkle_root;
        s.leaf_count = leaf_count;
        s.depth = depth;
        s.allow_reuse = kind == SetKind::Practice;
        s.published_at = Clock::get()?.unix_timestamp;
        s.bump = ctx.bumps.candidate_set;
        Ok(())
    }

    pub fn authority_create_round(ctx: Context<CreateRound>, args: CreateRoundArgs) -> Result<()> {
        let set = &ctx.accounts.candidate_set;
        let card_count = args.card_count as usize;
        require!(card_count >= 1 && card_count <= MAX_CARDS, BeaglyError::InvalidRoundParams);
        require!(set.leaf_count as usize >= card_count, BeaglyError::InvalidRoundParams);
        require!(args.close_ts > args.open_ts && args.pick_reveal_secs >= 0 && args.settle_secs > 0, BeaglyError::InvalidRoundParams);
        match args.kind {
            RoundKind::Practice => require!(set.kind == SetKind::Practice && args.stake_per_card == 0 && !args.sealed_picks, BeaglyError::InvalidRoundParams),
            RoundKind::Ranked => require!(set.kind == SetKind::Arena && args.stake_per_card == 0, BeaglyError::InvalidRoundParams),
            RoundKind::Arena => require!(set.kind == SetKind::Arena && args.stake_per_card > 0, BeaglyError::InvalidRoundParams),
        }
        let clock = Clock::get()?;
        let r = &mut ctx.accounts.round;
        r.round_id = args.round_id;
        r.candidate_set = set.key();
        r.mint = ctx.accounts.mint.key();
        r.vault = ctx.accounts.vault.key();
        r.kind = args.kind;
        r.status = RoundStatus::AwaitingDraw;
        r.card_count = args.card_count;
        r.sealed_picks = args.sealed_picks;
        r.fee_bps = ctx.accounts.config.fee_bps;
        r.stake_per_card = args.stake_per_card;
        r.open_ts = args.open_ts;
        r.close_ts = args.close_ts;
        r.pick_reveal_deadline = args.close_ts + args.pick_reveal_secs;
        r.settle_deadline = r.pick_reveal_deadline + args.settle_secs;
        r.seed_slot = clock.slot + SEED_SLOT_DELAY;
        r.bump = ctx.bumps.round;
        r.vault_bump = ctx.bumps.vault;
        emit!(RoundCreated { round_id: r.round_id, kind: r.kind, seed_slot: r.seed_slot });
        Ok(())
    }

    /// Permissionless. Reads the hash of the first produced slot >= seed_slot.
    pub fn public_draw_round(ctx: Context<DrawRound>) -> Result<()> {
        let clock = Clock::get()?;
        let r = &mut ctx.accounts.round;
        require!(r.status == RoundStatus::AwaitingDraw, BeaglyError::WrongRoundStatus);
        require!(clock.slot > r.seed_slot, BeaglyError::SeedSlotNotReached);
        let slot_hash = find_slot_hash(&ctx.accounts.slot_hashes.try_borrow_data()?, r.seed_slot)?;
        let set = &mut ctx.accounts.candidate_set;
        let seed = hashing::draw_seed(r.round_id, r.seed_slot, &slot_hash, &set.merkle_root);
        let bucket = set.leaf_count / r.card_count as u32;
        for i in 0..r.card_count {
            let start = i as u32 * bucket;
            let rnd = (hashing::draw_rand(&seed, i) % bucket as u64) as u32;
            let mut chosen = None;
            for j in 0..bucket {
                let idx = start + (rnd + j) % bucket;
                let (byte, bit) = ((idx / 8) as usize, idx % 8);
                if set.allow_reuse || set.used_bitmap[byte] & (1 << bit) == 0 {
                    if !set.allow_reuse {
                        set.used_bitmap[byte] |= 1 << bit;
                        set.used_count += 1;
                    }
                    chosen = Some(idx);
                    break;
                }
            }
            r.card_indices[i as usize] = chosen.ok_or(BeaglyError::BucketExhausted)?;
        }
        r.seed = seed;
        r.drawn_slot = clock.slot;
        r.status = RoundStatus::Open;
        emit!(RoundDrawn { round_id: r.round_id, seed, card_indices: r.card_indices });
        Ok(())
    }

    pub fn player_submit_picks(ctx: Context<SubmitPicks>, input: PickInput) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let r = &mut ctx.accounts.round;
        require!(r.kind != RoundKind::Practice, BeaglyError::PracticeNoPicks);
        require!(r.status == RoundStatus::Open && now >= r.open_ts && now < r.close_ts, BeaglyError::PicksClosed);
        let e = &mut ctx.accounts.entry;
        e.round = r.key();
        e.player = ctx.accounts.player.key();
        e.rent_payer = ctx.accounts.rent_payer.key();
        e.submitted_at = now;
        e.bump = ctx.bumps.entry;
        match input {
            PickInput::Plain { mask } => {
                require!(!r.sealed_picks, BeaglyError::PickTypeMismatch);
                require!(mask >> r.card_count == 0, BeaglyError::InvalidPicksMask);
                e.picks_mask = mask;
                e.revealed = true;
                apply_counts(r, mask);
            }
            PickInput::Sealed { hash } => {
                require!(r.sealed_picks, BeaglyError::PickTypeMismatch);
                e.picks_hash = hash;
            }
        }
        r.entry_count += 1;
        if r.stake_per_card > 0 {
            let amount = r.stake_per_card.checked_mul(r.card_count as u64).ok_or(BeaglyError::MathOverflow)?;
            let from = ctx.accounts.player_token.as_ref().ok_or(BeaglyError::MissingTokenAccounts)?;
            token_interface::transfer_checked(
                CpiContext::new(
                    ctx.accounts.token_program.key(),
                    TransferChecked {
                        from: from.to_account_info(),
                        mint: ctx.accounts.mint.to_account_info(),
                        to: ctx.accounts.vault.to_account_info(),
                        authority: ctx.accounts.player.to_account_info(),
                    },
                ),
                amount,
                ctx.accounts.mint.decimals,
            )?;
            e.stake_total = amount;
            r.total_staked = r.total_staked.checked_add(amount).ok_or(BeaglyError::MathOverflow)?;
        }
        emit!(PicksSubmitted { round_id: r.round_id, player: e.player, sealed: r.sealed_picks, picks_mask: e.picks_mask });
        Ok(())
    }

    /// Permissionless: backend cranks it with the salt the client handed over; player can self-reveal.
    pub fn public_reveal_picks(ctx: Context<RevealPicks>, mask: u16, salt: [u8; 32]) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let r = &mut ctx.accounts.round;
        let e = &mut ctx.accounts.entry;
        require!(r.status == RoundStatus::Open && now >= r.close_ts && now < r.pick_reveal_deadline, BeaglyError::PickRevealWindowClosed);
        require!(!e.revealed, BeaglyError::PicksAlreadyRevealed);
        require!(mask >> r.card_count == 0, BeaglyError::InvalidPicksMask);
        let h = hashing::picks_hash(r.round_id, &e.player.to_bytes(), mask, &salt);
        require!(h == e.picks_hash, BeaglyError::PicksHashMismatch);
        e.picks_mask = mask;
        e.revealed = true;
        apply_counts(r, mask);
        emit!(PicksRevealed { round_id: r.round_id, player: e.player, picks_mask: mask });
        Ok(())
    }

    /// Permissionless after close: only the holder of the preimages (backend) can produce valid ones.
    pub fn public_reveal_cards(ctx: Context<RevealCards>, reveals: Vec<CardReveal>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let r = &mut ctx.accounts.round;
        let set = &ctx.accounts.candidate_set;
        require!(r.status == RoundStatus::Open, BeaglyError::WrongRoundStatus);
        require!(now >= r.close_ts, BeaglyError::RoundNotClosed);
        if r.sealed_picks && now < r.pick_reveal_deadline {
            require!(r.revealed_entry_count == r.entry_count, BeaglyError::PickRevealPending);
        }
        for rv in reveals.iter() {
            let i = rv.card_index;
            require!((i as usize) < r.card_count as usize, BeaglyError::InvalidCardIndex);
            require!(r.revealed_mask & (1 << i) == 0, BeaglyError::CardAlreadyRevealed);
            require!(rv.outcome <= 1, BeaglyError::InvalidOutcome);
            require!(rv.proof.len() == set.depth as usize, BeaglyError::InvalidProofLength);
            let leaf_index = r.card_indices[i as usize];
            let leaf = hashing::leaf_hash(set.set_id, leaf_index, rv.outcome, &rv.meta_hash, &rv.salt);
            let root = hashing::merkle_root_from_proof(leaf, leaf_index, &rv.proof);
            require!(root == set.merkle_root, BeaglyError::CommitmentMismatch);
            r.revealed_mask |= 1 << i;
            if rv.outcome == 1 {
                r.outcomes_mask |= 1 << i;
            }
            emit!(CardRevealed { round_id: r.round_id, card_index: i, leaf_index, outcome: rv.outcome, meta_hash: rv.meta_hash });
        }
        let full = (1u16 << r.card_count) - 1;
        if r.revealed_mask == full {
            let mut fee: u64 = 0;
            for c in 0..r.card_count as usize {
                let (winners, losers) = winners_losers(r, c);
                if winners > 0 && losers > 0 {
                    let losing_pool = (losers as u128) * (r.stake_per_card as u128);
                    fee += (losing_pool * r.fee_bps as u128 / 10_000) as u64;
                }
            }
            r.fee_amount = fee;
            r.status = RoundStatus::Settled;
            emit!(RoundSettled { round_id: r.round_id, outcomes_mask: r.outcomes_mask, fee_amount: fee });
        }
        Ok(())
    }

    /// Permissionless liveness guarantee: unrevealed after settle_deadline (or draw expired) => refunds.
    pub fn public_cancel_round(ctx: Context<CancelRound>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let r = &mut ctx.accounts.round;
        let draw_expired = r.status == RoundStatus::AwaitingDraw
            && find_slot_hash(&ctx.accounts.slot_hashes.try_borrow_data()?, r.seed_slot).is_err()
            && Clock::get()?.slot > r.seed_slot;
        let reveal_missed = r.status == RoundStatus::Open && now >= r.settle_deadline;
        let is_admin = ctx.accounts.caller.key() == ctx.accounts.config.admin
            && matches!(r.status, RoundStatus::AwaitingDraw | RoundStatus::Open);
        require!(draw_expired || reveal_missed || is_admin, BeaglyError::CannotCancelYet);
        r.status = RoundStatus::Cancelled;
        emit!(RoundCancelled { round_id: r.round_id });
        Ok(())
    }

    /// Permissionless crank: pays the entry owner's token account, closes entry to rent_payer.
    pub fn public_claim(ctx: Context<Claim>) -> Result<()> {
        let r = &mut ctx.accounts.round;
        let e = &ctx.accounts.entry;
        let (payout, correct) = match r.status {
            RoundStatus::Cancelled => (e.stake_total, 0u8),
            RoundStatus::Settled => compute_payout(r, e)?,
            _ => return err!(BeaglyError::NotClaimable),
        };
        if payout > 0 {
            let to = ctx.accounts.player_token.as_ref().ok_or(BeaglyError::MissingTokenAccounts)?;
            require_keys_eq!(to.owner, e.player, BeaglyError::Unauthorized);
            let id_bytes = r.round_id.to_le_bytes();
            let seeds: &[&[u8]] = &[b"round", &id_bytes, &[r.bump]];
            token_interface::transfer_checked(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.key(),
                    TransferChecked {
                        from: ctx.accounts.vault.to_account_info(),
                        mint: ctx.accounts.mint.to_account_info(),
                        to: to.to_account_info(),
                        authority: r.to_account_info(),
                    },
                    &[seeds],
                ),
                payout,
                ctx.accounts.mint.decimals,
            )?;
        }
        r.claimed_count += 1;
        r.total_paid = r.total_paid.checked_add(payout).ok_or(BeaglyError::MathOverflow)?;
        emit!(EntryClaimed { round_id: r.round_id, player: e.player, correct, payout });
        Ok(())
    }

    /// After every entry is claimed: send fee + rounding dust to treasury, close the vault.
    pub fn authority_sweep_round(ctx: Context<SweepRound>) -> Result<()> {
        let r = &mut ctx.accounts.round;
        require!(matches!(r.status, RoundStatus::Settled | RoundStatus::Cancelled), BeaglyError::WrongRoundStatus);
        require!(r.claimed_count == r.entry_count, BeaglyError::WrongRoundStatus);
        let id_bytes = r.round_id.to_le_bytes();
        let seeds: &[&[u8]] = &[b"round", &id_bytes, &[r.bump]];
        let rest = ctx.accounts.vault.amount;
        if rest > 0 {
            token_interface::transfer_checked(
                CpiContext::new_with_signer(
                    ctx.accounts.token_program.key(),
                    TransferChecked {
                        from: ctx.accounts.vault.to_account_info(),
                        mint: ctx.accounts.mint.to_account_info(),
                        to: ctx.accounts.treasury_token.to_account_info(),
                        authority: r.to_account_info(),
                    },
                    &[seeds],
                ),
                rest,
                ctx.accounts.mint.decimals,
            )?;
        }
        token_interface::close_account(CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            CloseAccount {
                account: ctx.accounts.vault.to_account_info(),
                destination: ctx.accounts.authority.to_account_info(),
                authority: r.to_account_info(),
            },
            &[seeds],
        ))?;
        r.fee_withdrawn = true;
        Ok(())
    }
}

fn apply_counts(r: &mut Round, mask: u16) {
    for c in 0..r.card_count as usize {
        if mask & (1 << c) != 0 {
            r.run_counts[c] += 1;
        }
    }
    r.revealed_entry_count += 1;
}

/// winners = revealed entries that picked the true outcome; losers = everyone else (incl. unrevealed).
fn winners_losers(r: &Round, c: usize) -> (u32, u32) {
    let run = r.run_counts[c];
    let winners = if r.outcomes_mask & (1 << c) != 0 { run } else { r.revealed_entry_count - run };
    (winners, r.entry_count - winners)
}

/// Per-card parimutuel. Fee only on the losing side. No winners on a card => refund that card's stake.
fn compute_payout(r: &Round, e: &PlayerEntry) -> Result<(u64, u8)> {
    let mut payout: u128 = 0;
    let mut correct = 0u8;
    let stake = r.stake_per_card as u128;
    for c in 0..r.card_count as usize {
        let (winners, losers) = winners_losers(r, c);
        let truth_run = r.outcomes_mask & (1 << c) != 0;
        let picked_run = e.picks_mask & (1 << c) != 0;
        let is_correct = e.revealed && truth_run == picked_run;
        if is_correct {
            correct += 1;
        }
        if winners == 0 {
            payout += stake; // nobody right on this card: refund
        } else if is_correct {
            let losing_pool = losers as u128 * stake;
            let net = losing_pool - losing_pool * r.fee_bps as u128 / 10_000;
            payout += stake + net / winners as u128;
        }
    }
    Ok((u64::try_from(payout).map_err(|_| BeaglyError::MathOverflow)?, correct))
}

/// SlotHashes layout: u64 LE count, then (slot u64 LE, hash [32]) entries, newest first.
/// Returns the hash of the earliest produced slot >= target.
fn find_slot_hash(data: &[u8], target: u64) -> Result<[u8; 32]> {
    require!(data.len() >= 8, BeaglyError::BadSlotHashes);
    let n = u64::from_le_bytes(data[0..8].try_into().unwrap()) as usize;
    require!(data.len() >= 8 + n * 40 && n > 0, BeaglyError::BadSlotHashes);
    let slot_at = |i: usize| u64::from_le_bytes(data[8 + i * 40..16 + i * 40].try_into().unwrap());
    // The oldest entry must be <= target, otherwise target may have scrolled out of the window.
    require!(slot_at(n - 1) <= target, BeaglyError::SeedSlotExpired);
    let mut found: Option<usize> = None;
    for i in 0..n {
        if slot_at(i) >= target {
            found = Some(i);
        } else {
            break;
        }
    }
    let i = found.ok_or(BeaglyError::SeedSlotNotReached)?;
    let mut h = [0u8; 32];
    h.copy_from_slice(&data[16 + i * 40..48 + i * 40]);
    Ok(h)
}

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,
    #[account(init, payer = admin, space = 8 + GlobalConfig::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, GlobalConfig>,
    /// Blocks init front-running: only the program's upgrade authority may init.
    #[account(constraint = program.programdata_address()? == Some(program_data.key()))]
    pub program: Program<'info, crate::program::BeaglyProg>,
    #[account(constraint = program_data.upgrade_authority_address == Some(admin.key()) @ BeaglyError::Unauthorized)]
    pub program_data: Account<'info, ProgramData>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(set_id: u32)]
pub struct PublishCandidates<'info> {
    #[account(mut, address = config.round_authority @ BeaglyError::Unauthorized)]
    pub authority: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump,
        constraint = config.status == ProgramStatus::Active @ BeaglyError::Paused)]
    pub config: Account<'info, GlobalConfig>,
    #[account(init, payer = authority, space = 8 + CandidateSet::INIT_SPACE,
        seeds = [b"candidates", set_id.to_le_bytes().as_ref()], bump)]
    pub candidate_set: Box<Account<'info, CandidateSet>>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(args: CreateRoundArgs)]
pub struct CreateRound<'info> {
    #[account(mut, address = config.round_authority @ BeaglyError::Unauthorized)]
    pub authority: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump,
        constraint = config.status == ProgramStatus::Active @ BeaglyError::Paused)]
    pub config: Account<'info, GlobalConfig>,
    pub candidate_set: Box<Account<'info, CandidateSet>>,
    #[account(init, payer = authority, space = 8 + Round::INIT_SPACE,
        seeds = [b"round", args.round_id.to_le_bytes().as_ref()], bump)]
    pub round: Box<Account<'info, Round>>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(init, payer = authority, seeds = [b"vault", round.key().as_ref()], bump,
        token::mint = mint, token::authority = round, token::token_program = token_program)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct DrawRound<'info> {
    #[account(mut)]
    pub round: Box<Account<'info, Round>>,
    #[account(mut, address = round.candidate_set)]
    pub candidate_set: Box<Account<'info, CandidateSet>>,
    /// CHECK: address-constrained sysvar, parsed manually (too large to deserialize)
    #[account(address = SLOT_HASHES_ID)]
    pub slot_hashes: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct SubmitPicks<'info> {
    pub player: Signer<'info>,
    /// Fee/rent sponsor (backend) or the player themself.
    #[account(mut)]
    pub rent_payer: Signer<'info>,
    #[account(mut)]
    pub round: Box<Account<'info, Round>>,
    #[account(init, payer = rent_payer, space = 8 + PlayerEntry::INIT_SPACE,
        seeds = [b"entry", round.key().as_ref(), player.key().as_ref()], bump)]
    pub entry: Account<'info, PlayerEntry>,
    #[account(address = round.mint)]
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(mut, address = round.vault)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, token::mint = mint, token::authority = player, token::token_program = token_program)]
    pub player_token: Option<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RevealPicks<'info> {
    #[account(mut)]
    pub round: Box<Account<'info, Round>>,
    #[account(mut, has_one = round, seeds = [b"entry", round.key().as_ref(), entry.player.as_ref()], bump = entry.bump)]
    pub entry: Account<'info, PlayerEntry>,
}

#[derive(Accounts)]
pub struct RevealCards<'info> {
    #[account(mut)]
    pub round: Box<Account<'info, Round>>,
    #[account(address = round.candidate_set)]
    pub candidate_set: Box<Account<'info, CandidateSet>>,
}

#[derive(Accounts)]
pub struct CancelRound<'info> {
    pub caller: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, GlobalConfig>,
    #[account(mut)]
    pub round: Box<Account<'info, Round>>,
    /// CHECK: address-constrained sysvar
    #[account(address = SLOT_HASHES_ID)]
    pub slot_hashes: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct Claim<'info> {
    #[account(mut)]
    pub round: Box<Account<'info, Round>>,
    #[account(mut, has_one = round, has_one = rent_payer, close = rent_payer,
        seeds = [b"entry", round.key().as_ref(), entry.player.as_ref()], bump = entry.bump)]
    pub entry: Account<'info, PlayerEntry>,
    /// CHECK: receives the entry rent; checked by has_one
    #[account(mut)]
    pub rent_payer: UncheckedAccount<'info>,
    #[account(address = round.mint)]
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(mut, address = round.vault)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, token::mint = mint, token::token_program = token_program)]
    pub player_token: Option<InterfaceAccount<'info, TokenAccount>>,
    pub token_program: Interface<'info, TokenInterface>,
}

#[derive(Accounts)]
pub struct SweepRound<'info> {
    #[account(mut, address = config.round_authority @ BeaglyError::Unauthorized)]
    pub authority: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, GlobalConfig>,
    #[account(mut)]
    pub round: Box<Account<'info, Round>>,
    #[account(address = round.mint)]
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(mut, address = round.vault)]
    pub vault: InterfaceAccount<'info, TokenAccount>,
    #[account(mut, token::mint = mint, token::authority = config.treasury, token::token_program = token_program)]
    pub treasury_token: InterfaceAccount<'info, TokenAccount>,
    pub token_program: Interface<'info, TokenInterface>,
}
