//! Battle Royale settings, room creation and registration.
mod common;

use anchor_lang::Space;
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
fn royale_settings_version_is_set_once_and_reserved_is_zero() {
    let (mut env, _) = setup();
    let s: RoyaleSettings = env.fetch(&royale_settings_pda());
    assert_eq!(s.version, RoyaleSettings::VERSION);
    assert_eq!(s.version, 1);
    assert_eq!(s._reserved, [0u8; RoyaleSettings::RESERVED]);
    let data = env.raw(&royale_settings_pda());
    assert_eq!(data.len(), 8 + RoyaleSettings::INIT_SPACE);
    assert_version_byte(&data, 1);
    // A second call updates the rules on the existing account and keeps the layout.
    let mut p = default_royale_params();
    p.rounds_max += 1;
    env.set_royale_settings(p);
    let s: RoyaleSettings = env.fetch(&royale_settings_pda());
    assert_eq!((s.version, s.params), (1, p));
    assert_eq!(s._reserved, [0u8; RoyaleSettings::RESERVED]);
}

#[test]
fn royale_settings_reject_bad_values_and_non_admins() {
    let (mut env, _) = setup();
    let auth = env.authority.insecure_clone();
    let base = default_royale_params();
    let bad = [
        RoyaleParams {
            max_players: 1,
            ..base
        },
        RoyaleParams {
            max_players: 17,
            ..base
        },
        RoyaleParams {
            rounds_max: 0,
            ..base
        },
        RoyaleParams {
            fee_bps: MAX_FEE_BPS + 1,
            ..base
        },
        RoyaleParams {
            pick_time_secs: 1,
            ..base
        },
        RoyaleParams {
            allowed_entries: [0; 4],
            ..base
        },
        RoyaleParams {
            max_lead_secs: -1,
            ..base
        },
        RoyaleParams {
            stuck_timeout_secs: 30,
            ..base
        },
    ];
    for params in bad {
        let i = env.set_royale_settings_ix(&auth.pubkey(), params);
        assert_beagly_err(env.send(&[i], &auth, &[]), BeaglyError::InvalidParams);
    }
    let mallory = env.new_wallet();
    let i = env.set_royale_settings_ix(&mallory.pubkey(), base);
    assert_beagly_err(env.send(&[i], &mallory, &[]), BeaglyError::Unauthorized);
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
    assert_eq!(r.version, Room::VERSION);
    assert_eq!(r.version, 1);
    let data = env.raw(&room_pda(7));
    assert_eq!(data.len(), 8 + Room::INIT_SPACE);
    assert_version_byte(&data, 1);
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
fn schedule_room_rejects_non_admin_bad_entry_window_and_set_kind() {
    let (mut env, _) = setup();
    let auth = env.authority.insecure_clone();
    let now = env.now();
    let mallory = env.new_wallet();
    let i = env.schedule_room_ix(&mallory.pubkey(), 1, 3, 5 * USDC, now + 60, false);
    assert_beagly_err(env.send(&[i], &mallory, &[]), BeaglyError::Unauthorized);
    let i = env.schedule_room_ix(&auth.pubkey(), 1, 3, 7 * USDC, now + 60, false);
    assert_beagly_err(env.send(&[i], &auth, &[]), BeaglyError::EntryNotAllowed);
    let i = env.schedule_room_ix(&auth.pubkey(), 1, 3, 5 * USDC, now - 1, false);
    assert_beagly_err(env.send(&[i], &auth, &[]), BeaglyError::InvalidStartTime);
    let i = env.schedule_room_ix(&auth.pubkey(), 1, 3, 5 * USDC, now + 3601, false);
    assert_beagly_err(env.send(&[i], &auth, &[]), BeaglyError::InvalidStartTime);
    let quick = TestSet::with_rugs(4, 16, 8, 4);
    env.publish(&quick, CardSetKind::Quick);
    let i = env.schedule_room_ix(&auth.pubkey(), 1, 4, 5 * USDC, now + 60, false);
    assert_beagly_err(env.send(&[i], &auth, &[]), BeaglyError::WrongCardSetKind);
}

#[test]
fn player_creates_a_private_room() {
    let (mut env, _) = setup();
    let p = env.player(100 * USDC, 50 * USDC, 50 * USDC);
    let relayer = env.relayer.insecure_clone();
    let start = env.now() + 120;
    let id = PRIVATE_ROOM_ID_MIN + 9;
    let i = env.create_private_room_ix(&p.session.pubkey(), &p, id, 3, 10 * USDC, start);
    ok(env.send(&[i], &relayer, &[&p.session]));
    let r = env.room(id);
    assert!(r.private);
    assert_eq!(r.version, 1);
    assert_eq!(r.creator, p.owner.pubkey());
    assert_eq!(r.rent_payer, relayer.pubkey());
    let mallory = env.new_wallet();
    let i = env.create_private_room_ix(
        &mallory.pubkey(),
        &p,
        PRIVATE_ROOM_ID_MIN + 10,
        3,
        10 * USDC,
        start,
    );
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

#[test]
fn private_room_join_requires_the_relayer_cosignature() {
    let (mut env, _) = setup();
    let start = env.now() + 600;
    env.schedule_room(2, 3, 5 * USDC, start, true);
    let p = env.player(100 * USDC, 50 * USDC, 50 * USDC);
    let payer = env.new_wallet();
    let i = env.join_ix(&p.session.pubkey(), &p, 2, None);
    assert_beagly_err(
        env.send(&[i], &payer, &[&p.session]),
        BeaglyError::CosignerRequired,
    );
    let fake = Keypair::new();
    let i = env.join_ix(&p.session.pubkey(), &p, 2, Some(fake.pubkey()));
    assert_beagly_err(
        env.send(&[i], &payer, &[&p.session, &fake]),
        BeaglyError::CosignerRequired,
    );
    ok(env.join(&p, 2));
}

#[test]
fn join_rejects_duplicates_full_rooms_late_joins_and_empty_balances() {
    let (mut env, _) = setup();
    let start = env.now() + 600;
    env.schedule_room(1, 3, 10 * USDC, start, false);
    let ps: Vec<Player> = (0..5)
        .map(|_| env.player(100 * USDC, 50 * USDC, 50 * USDC))
        .collect();
    ok(env.join(&ps[0], 1));
    assert_beagly_err(env.join(&ps[0], 1), BeaglyError::AlreadyJoined);
    for p in &ps[1..4] {
        ok(env.join(p, 1));
    }
    assert_beagly_err(env.join(&ps[4], 1), BeaglyError::RoomFull);

    env.schedule_room(2, 3, 10 * USDC, start, false);
    let poor = env.player(100 * USDC, 5 * USDC, 50 * USDC);
    assert_beagly_err(env.join(&poor, 2), BeaglyError::InsufficientBalance);
    let capped = env.player(100 * USDC, 50 * USDC, 9 * USDC);
    assert_beagly_err(env.join(&capped, 2), BeaglyError::SessionLimitExceeded);
    env.set_time(start);
    assert_beagly_err(env.join(&ps[4], 2), BeaglyError::RegistrationClosed);
}

#[test]
fn pause_blocks_new_rooms_and_joins() {
    let (mut env, _) = setup();
    let start = env.now() + 600;
    env.schedule_room(1, 3, 5 * USDC, start, false);
    env.set_pause(PAUSE_ROYALE);
    let p = env.player(100 * USDC, 50 * USDC, 50 * USDC);
    assert_beagly_err(env.join(&p, 1), BeaglyError::Paused);
    let auth = env.authority.insecure_clone();
    let i = env.schedule_room_ix(&auth.pubkey(), 2, 3, 5 * USDC, start, false);
    assert_beagly_err(env.send(&[i], &auth, &[]), BeaglyError::Paused);
    let relayer = env.relayer.insecure_clone();
    let id = PRIVATE_ROOM_ID_MIN + 3;
    let i = env.create_private_room_ix(&p.session.pubkey(), &p, id, 3, 5 * USDC, start);
    assert_beagly_err(env.send(&[i], &relayer, &[&p.session]), BeaglyError::Paused);
}

#[test]
fn room_ids_are_split_between_scheduled_and_private_rooms() {
    let (mut env, _) = setup();
    let auth = env.authority.insecure_clone();
    let relayer = env.relayer.insecure_clone();
    let p = env.player(100 * USDC, 50 * USDC, 50 * USDC);
    let start = env.now() + 600;

    // A player cannot take a scheduled room's id (the squat): ids below 2^63 are refused.
    for id in [0, 1, PRIVATE_ROOM_ID_MIN - 1] {
        let i = env.create_private_room_ix(&p.session.pubkey(), &p, id, 3, 5 * USDC, start);
        assert_beagly_err(
            env.send(&[i], &relayer, &[&p.session]),
            BeaglyError::RoomIdOutOfRange,
        );
        assert!(env.svm.get_account(&room_pda(id)).is_none());
    }
    // The scheduler stays in the low half, public or private.
    for (id, private) in [
        (PRIVATE_ROOM_ID_MIN, false),
        (PRIVATE_ROOM_ID_MIN, true),
        (u64::MAX, false),
    ] {
        let i = env.schedule_room_ix(&auth.pubkey(), id, 3, 5 * USDC, start, private);
        assert_beagly_err(env.send(&[i], &auth, &[]), BeaglyError::RoomIdOutOfRange);
    }

    // Both edges of each range work.
    env.schedule_room(0, 3, 5 * USDC, start, false);
    env.schedule_room(PRIVATE_ROOM_ID_MIN - 1, 3, 5 * USDC, start, true);
    assert!(!env.room(0).private);
    assert!(env.room(PRIVATE_ROOM_ID_MIN - 1).private);
    for id in [PRIVATE_ROOM_ID_MIN, u64::MAX] {
        let i = env.create_private_room_ix(&p.session.pubkey(), &p, id, 3, 5 * USDC, start);
        ok(env.send(&[i], &relayer, &[&p.session]));
        let r = env.room(id);
        assert!(r.private);
        assert_eq!((r.room_id, r.creator), (id, p.owner.pubkey()));
    }
}
