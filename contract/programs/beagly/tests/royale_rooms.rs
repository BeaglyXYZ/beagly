//! Battle Royale settings, room creation and registration.
mod common;

use beagly::{constants::*, state::*, BeaglyError};
use common::*;
use solana_keypair::Keypair;
use solana_signer::Signer;

fn setup() -> (Env, TestSet) {
    let mut env = Env::new();
    env.set_royale_settings(default_royale_params());
    let set = TestSet::with_rugs(3, 64, 32, 6);
    env.publish(&set, CardSetKind::Royale);
    (env, set)
}

#[test]
fn admin_sets_royale_settings() {
    let (env, _) = setup();
    let s: RoyaleSettings = env.fetch(&royale_settings_pda());
    assert_eq!(s.params, default_royale_params());
}

#[test]
fn admin_schedules_a_room_that_copies_the_settings() {
    let (mut env, _) = setup();
    let start = env.now() + 600;
    env.schedule_room(7, 3, 5 * USDC, start, false);
    let r = env.room(7);
    assert_eq!(
        (r.room_id, r.private, r.entry, r.start_ts),
        (7, false, 5 * USDC, start)
    );
    assert_eq!(
        (r.max_players, r.rounds_max, r.fee_bps, r.pick_time_secs),
        (4, 3, 200, 15)
    );
    assert_eq!(r.status, RoomStatus::Open);
    assert_eq!(r.card_set, card_set_pda(3));
    assert_eq!(r.creator, env.authority.pubkey());
    // Later settings changes do not touch existing rooms.
    env.set_royale_settings(RoyaleParams {
        fee_bps: 0,
        ..default_royale_params()
    });
    assert_eq!(env.room(7).fee_bps, 200);
}

#[test]
fn player_creates_a_private_room() {
    let (mut env, _) = setup();
    let p = env.player(100 * USDC, 50 * USDC, 50 * USDC);
    let relayer = env.relayer.insecure_clone();
    let start = env.now() + 120;
    let i = env.create_private_room_ix(&p.session.pubkey(), &p, 9, 3, 10 * USDC, start);
    ok(env.send(&[i], &relayer, &[&p.session]));
    let r = env.room(9);
    assert!(r.private);
    assert_eq!(r.creator, p.owner.pubkey());
    assert_eq!(r.rent_payer, relayer.pubkey());
    let mallory = env.new_wallet();
    let i = env.create_private_room_ix(&mallory.pubkey(), &p, 10, 3, 10 * USDC, start);
    assert_beagly_err(
        env.send(&[i], &relayer, &[&mallory]),
        BeaglyError::Unauthorized,
    );
}

#[test]
fn join_debits_the_entry_from_the_internal_balance() {
    let (mut env, _) = setup();
    let start = env.now() + 600;
    env.schedule_room(1, 3, 5 * USDC, start, false);
    let p = env.player(100 * USDC, 50 * USDC, 20 * USDC);
    // Public rooms need no co-signer.
    let relayer = env.relayer.insecure_clone();
    let i = env.join_ix(&p.session.pubkey(), &p, 1, None);
    ok(env.send(&[i], &relayer, &[&p.session]));
    let a = env.player_account(&p);
    assert_eq!(
        (a.balance, a.session_spent, a.open_rooms),
        (45 * USDC, 5 * USDC, 1)
    );
    let r = env.room(1);
    assert_eq!((r.player_count, r.pot), (1, 5 * USDC));
    assert_eq!(r.players[0], p.account());
    // Tokens did not move: the entry is an internal ledger debit.
    assert_eq!(env.token_balance(&pool_token_pda()), 50 * USDC);
}
