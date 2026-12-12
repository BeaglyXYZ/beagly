//! Battle Royale rounds: elimination, void rounds, payouts, cancellation.
mod common;

use beagly::{state::*, BeaglyError, RoundCardDrawn, RoundSettled};
use common::*;
use solana_signer::Signer;
use Pick::*;

const E: u64 = 5 * USDC;

/// A scheduled room with `n` joined players (100 deposited each), started and its first card drawn.
fn room_with(n: usize) -> (Env, TestSet, Vec<Player>) {
    let mut env = Env::new();
    env.set_royale_settings(default_royale_params());
    let set = TestSet::with_rugs(3, 64, 32, 6);
    env.publish(&set, CardSetKind::Royale);
    let start = env.now() + 600;
    env.schedule_room(1, 3, E, start, false);
    let ps: Vec<Player> = (0..n)
        .map(|_| env.player(200 * USDC, 100 * USDC, 100 * USDC))
        .collect();
    for p in &ps {
        ok(env.join(p, 1));
    }
    env.start_and_draw(1, 3);
    (env, set, ps)
}

fn refs(ps: &[Player]) -> Vec<&Player> {
    ps.iter().collect()
}

#[test]
fn single_survivor_takes_the_pot_minus_fee() {
    let (mut env, set, ps) = room_with(3);
    let m = env.play_round(1, &set, &refs(&ps), &[Right, Wrong, Wrong]);
    println!(
        "CU royale_settle_round (finishing, depth 6): {}",
        m.compute_units_consumed
    );
    let r = env.room(1);
    assert_eq!(r.status, RoomStatus::Finished);
    assert_eq!(r.alive, 0b001);
    // Pot 15, fee 2% = 0.3, winner gets 14.7 (profit 9.7).
    assert_eq!((r.share, r.fee), (14_700_000, 300_000));
    assert_eq!(env.house().total_fees, 300_000);
    assert_eq!(env.token_balance(&house_token_pda()), 300_000);
    assert_eq!(env.claim_all(1, &refs(&ps)), vec![14_700_000, 0, 0]);
    assert_eq!(
        env.player_account(&ps[0]).balance,
        100 * USDC - E + 14_700_000
    );
    assert_eq!(env.player_account(&ps[1]).balance, 95 * USDC);
    assert_eq!(
        env.token_balance(&pool_token_pda()) + env.token_balance(&house_token_pda()),
        300 * USDC
    );
}

#[test]
fn everyone_right_until_rounds_max_gets_entry_minus_fee() {
    let (mut env, set, ps) = room_with(3);
    for _ in 0..3 {
        env.play_round(1, &set, &refs(&ps), &[Right, Right, Right]);
    }
    let r = env.room(1);
    assert_eq!(
        (r.status, r.round, r.alive),
        (RoomStatus::Finished, 3, 0b111)
    );
    // Nobody lost, so nobody profits: each gets E × (1 − f) = 4.9. The house adds nothing.
    assert_eq!(env.claim_all(1, &refs(&ps)), vec![4_900_000; 3]);
    assert_eq!(env.house().total_fees, 300_000);
    assert_eq!(env.house().total_paid, 0);
}

/// The worked example in docs/design/game-modes.md §2 (4 players, entry 5, fee 2%).
#[test]
fn design_doc_example_with_a_void_round() {
    let (mut env, set, ps) = room_with(4);
    let m = env.play_round(1, &set, &refs(&ps), &[Right, Right, Right, Wrong]);
    println!(
        "CU royale_settle_round (continuing, depth 6): {}",
        m.compute_units_consumed
    );
    assert_eq!(env.room(1).alive, 0b0111);
    let m = env.play_round(1, &set, &refs(&ps), &[Wrong, Wrong, Wrong, Right]);
    let ev: Vec<RoundSettled> = events(&m.logs);
    assert!(ev[0].void, "all alive players wrong: void round");
    assert_eq!(
        env.room(1).alive,
        0b0111,
        "nobody eliminated; the eliminated D does not count"
    );
    env.play_round(1, &set, &refs(&ps), &[Right, Wrong, Wrong, Right]);
    let r = env.room(1);
    assert_eq!(
        (r.status, r.alive, r.share),
        (RoomStatus::Finished, 0b0001, 19_600_000)
    );
    assert_eq!(env.claim_all(1, &refs(&ps)), vec![19_600_000, 0, 0, 0]);
}

#[test]
fn split_among_survivors_at_rounds_max() {
    let (mut env, set, ps) = room_with(4);
    env.play_round(1, &set, &refs(&ps), &[Right, Right, Right, Wrong]);
    env.play_round(1, &set, &refs(&ps), &[Right, Right, Right, Wrong]);
    env.play_round(1, &set, &refs(&ps), &[Right, Right, Right, Wrong]);
    // A, B, C survive: 19.6 / 3 = 6.533333 each; the rounding remainder goes to the house.
    let r = env.room(1);
    assert_eq!((r.alive, r.share, r.fee), (0b0111, 6_533_333, 400_001));
    assert_eq!(
        env.claim_all(1, &refs(&ps)),
        vec![6_533_333, 6_533_333, 6_533_333, 0]
    );
}

#[test]
fn a_player_who_does_not_reveal_or_commit_counts_as_wrong() {
    let (mut env, set, ps) = room_with(3);
    env.play_round(1, &set, &refs(&ps), &[Right, Hide, Skip]);
    let r = env.room(1);
    assert_eq!((r.status, r.alive), (RoomStatus::Finished, 0b001));
}

#[test]
fn nobody_picking_is_a_void_round() {
    let (mut env, set, ps) = room_with(2);
    let m = env.play_round(1, &set, &refs(&ps), &[Skip, Skip]);
    assert!(events::<RoundSettled>(&m.logs)[0].void);
    assert_eq!(env.room(1).alive, 0b11);
}

#[test]
fn royale_cards_are_drawn_once_and_outcomes_stay_hidden_until_settle() {
    let (mut env, set, ps) = room_with(2);
    let first = env.room(1).card;
    assert_eq!(env.card_set(3).used_count, 1);
    let m = env.play_round(1, &set, &refs(&ps), &[Right, Right]);
    assert!(
        events::<RoundCardDrawn>(&m.logs).is_empty(),
        "settle does not draw in the same tx"
    );
    // The next card was drawn by a separate crank; it is a different leaf.
    assert_eq!(env.card_set(3).used_count, 2);
    assert_ne!(env.room(1).card, first);
    let r = env.room(1);
    assert_eq!(
        (r.picks, r.committed, r.revealed),
        (0, 0, 0),
        "picks reset for the new round"
    );
}

#[test]
fn commit_and_reveal_rules() {
    let (mut env, set, ps) = room_with(3);
    let relayer = env.relayer.insecure_clone();
    let r = env.room(1);
    let truth = set.outcomes[r.card as usize];
    let salt = pick_salt(1, 0, 0);
    let c0 = beagly::hashing::picks_hash(r.draw_id, &r.players[0].to_bytes(), truth as u16, &salt);
    // A stranger key cannot commit for a player.
    let mallory = env.new_wallet();
    let i = env.commit_ix(&mallory.pubkey(), &ps[0], 1, c0);
    assert_beagly_err(
        env.send(&[i], &relayer, &[&mallory]),
        BeaglyError::Unauthorized,
    );
    let i = env.commit_ix(&ps[0].session.pubkey(), &ps[0], 1, c0);
    ok(env.send(&[i.clone()], &relayer, &[&ps[0].session]));
    assert_beagly_err(
        env.send(&[i], &relayer, &[&ps[0].session]),
        BeaglyError::AlreadyCommitted,
    );
    // Not everyone committed and the window is open: no reveal yet (nobody can copy a pick).
    assert_beagly_err(
        env.crank(env.reveal_pick_ix(1, 0, truth, salt)),
        BeaglyError::RevealNotOpen,
    );
    // Card cannot be revealed before the picks.
    assert_beagly_err(
        env.crank(env.settle_round_ix(1, 3, &set.reveal(r.card))),
        BeaglyError::RoundNotReady,
    );
    env.set_time(r.pick_deadline);
    let c1 = beagly::hashing::picks_hash(r.draw_id, &r.players[1].to_bytes(), 0, &salt);
    let i = env.commit_ix(&ps[1].session.pubkey(), &ps[1], 1, c1);
    assert_beagly_err(
        env.send(&[i], &relayer, &[&ps[1].session]),
        BeaglyError::PickWindowClosed,
    );
    assert_beagly_err(
        env.crank(env.reveal_pick_ix(1, 0, truth ^ 1, salt)),
        BeaglyError::PickHashMismatch,
    );
    assert_beagly_err(
        env.crank(env.reveal_pick_ix(1, 1, truth, salt)),
        BeaglyError::NotCommitted,
    );
    ok(env.crank(env.reveal_pick_ix(1, 0, truth, salt)));
    assert_beagly_err(
        env.crank(env.reveal_pick_ix(1, 0, truth, salt)),
        BeaglyError::AlreadyRevealed,
    );
    // Wrong card proof is rejected.
    let mut bad = set.reveal(r.card);
    bad.outcome ^= 1;
    assert_beagly_err(
        env.crank(env.settle_round_ix(1, 3, &bad)),
        BeaglyError::CommitmentMismatch,
    );
    let m = ok(env.crank(env.settle_round_ix(1, 3, &set.reveal(r.card))));
    assert_eq!(events::<RoundSettled>(&m.logs)[0].right, 0b001);
    assert_eq!(env.room(1).status, RoomStatus::Finished);
}

#[test]
fn eliminated_players_cannot_commit() {
    let (mut env, set, ps) = room_with(3);
    env.play_round(1, &set, &refs(&ps), &[Right, Right, Wrong]);
    let r = env.room(1);
    assert_eq!(r.alive, 0b011);
    let relayer = env.relayer.insecure_clone();
    let i = env.commit_ix(&ps[2].session.pubkey(), &ps[2], 1, [1u8; 32]);
    assert_beagly_err(
        env.send(&[i], &relayer, &[&ps[2].session]),
        BeaglyError::PlayerNotInRoom,
    );
}

#[test]
fn reveal_window_closes() {
    let (mut env, set, ps) = room_with(2);
    let relayer = env.relayer.insecure_clone();
    let r = env.room(1);
    let salt = pick_salt(1, 0, 0);
    let c = beagly::hashing::picks_hash(r.draw_id, &r.players[0].to_bytes(), 1, &salt);
    ok(env.send(
        &[env.commit_ix(&ps[0].session.pubkey(), &ps[0], 1, c)],
        &relayer,
        &[&ps[0].session],
    ));
    env.set_time(r.reveal_deadline);
    assert_beagly_err(
        env.crank(env.reveal_pick_ix(1, 0, 1, salt)),
        BeaglyError::RevealNotOpen,
    );
    ok(env.crank(env.settle_round_ix(1, 3, &set.reveal(r.card))));
}

#[test]
fn room_with_fewer_than_two_players_is_cancelled_and_refunded() {
    let mut env = Env::new();
    env.set_royale_settings(default_royale_params());
    let set = TestSet::with_rugs(3, 64, 32, 6);
    env.publish(&set, CardSetKind::Royale);
    let start = env.now() + 600;
    env.schedule_room(1, 3, E, start, false);
    let p = env.player(200 * USDC, 100 * USDC, 100 * USDC);
    ok(env.join(&p, 1));
    assert_beagly_err(env.crank(env.cancel_room_ix(1)), BeaglyError::CannotCancel);
    env.set_time(start);
    assert_beagly_err(
        env.crank(env.start_room_ix(1, 3)),
        BeaglyError::NotEnoughPlayers,
    );
    ok(env.crank(env.cancel_room_ix(1)));
    assert_eq!(env.room(1).status, RoomStatus::Cancelled);
    assert_beagly_err(
        env.crank(env.close_room_ix(1, &env.authority.pubkey())),
        BeaglyError::RoomNotClosable,
    );
    assert_eq!(env.claim_all(1, &[&p]), vec![E]);
    assert_beagly_err(
        env.crank(env.claim_ix(1, &p.account())),
        BeaglyError::AlreadyClaimed,
    );
    let a = env.player_account(&p);
    assert_eq!((a.balance, a.open_rooms), (100 * USDC, 0));
    ok(env.crank(env.close_room_ix(1, &env.authority.pubkey())));
    assert!(!env.exists(&room_pda(1)));
}

#[test]
fn stuck_room_is_cancelled_after_its_deadline_and_refunded_in_full() {
    let (mut env, _set, ps) = room_with(3);
    // The card is drawn but nobody ever settles the round (e.g. the reveal is withheld).
    let r = env.room(1);
    assert_beagly_err(
        env.crank(env.claim_ix(1, &ps[0].account())),
        BeaglyError::WrongRoomStatus,
    );
    env.set_time(r.deadline - 1);
    assert_beagly_err(env.crank(env.cancel_room_ix(1)), BeaglyError::CannotCancel);
    env.set_time(r.deadline);
    ok(env.crank(env.cancel_room_ix(1)));
    assert_eq!(env.claim_all(1, &refs(&ps)), vec![E; 3]);
    assert_eq!(env.house().total_fees, 0, "no fee on a cancelled room");
}

#[test]
fn finished_room_closes_after_every_claim() {
    let (mut env, set, ps) = room_with(2);
    env.play_round(1, &set, &refs(&ps), &[Right, Wrong]);
    let auth = env.authority.pubkey();
    ok(env.crank(env.claim_ix(1, &ps[0].account())));
    assert_beagly_err(
        env.crank(env.close_room_ix(1, &auth)),
        BeaglyError::RoomNotClosable,
    );
    ok(env.crank(env.claim_ix(1, &ps[1].account())));
    ok(env.crank(env.close_room_ix(1, &auth)));
}

#[test]
fn pause_does_not_freeze_a_running_room() {
    let (mut env, set, ps) = room_with(2);
    env.set_pause(beagly::constants::PAUSE_ROYALE);
    env.play_round(1, &set, &refs(&ps), &[Right, Wrong]);
    assert_eq!(env.room(1).status, RoomStatus::Finished);
    assert_eq!(env.claim_all(1, &refs(&ps)), vec![9_800_000, 0]);
}

#[test]
fn settle_round_compute_units_at_depth_14() {
    let mut env = Env::new();
    env.set_royale_settings(RoyaleParams {
        max_players: 16,
        ..default_royale_params()
    });
    let set = TestSet::with_rugs(3, 16_384, 8_192, 14);
    env.publish(&set, CardSetKind::Royale);
    let start = env.now() + 600;
    env.schedule_room(1, 3, E, start, false);
    let ps: Vec<Player> = (0..16)
        .map(|_| env.player(200 * USDC, 100 * USDC, 100 * USDC))
        .collect();
    for p in &ps {
        ok(env.join(p, 1));
    }
    env.start_and_draw(1, 3);
    let picks: Vec<Pick> = (0..16)
        .map(|i| if i % 3 == 0 { Right } else { Wrong })
        .collect();
    let m = env.play_round(1, &set, &refs(&ps), &picks);
    println!(
        "CU royale_settle_round (16 players, depth 14): {}",
        m.compute_units_consumed
    );
    assert!(m.compute_units_consumed < 200_000);
    assert_eq!(env.room(1).alive.count_ones(), 6);
}
