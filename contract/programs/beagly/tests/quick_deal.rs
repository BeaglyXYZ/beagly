mod common;

use std::collections::BTreeSet;

use anchor_lang::Space;

use beagly::{constants::*, hashing, state::*, BeaglyError};
use common::*;
use solana_signer::Signer;

fn setup(n: usize) -> (Env, TestSet, Player) {
    let mut env = Env::new();
    env.fund_house(1_000 * USDC);
    let set = TestSet::with_rugs(1, n, n * 6 / 10, 7);
    env.publish(&set, CardSetKind::Quick);
    let p = env.player(100 * USDC, 100 * USDC, 100 * USDC);
    (env, set, p)
}

#[test]
fn deal_draws_five_unused_cards_anyone_can_recompute() {
    let (mut env, set, p) = setup(100);
    let deal = env.deal(&p, 1);
    let d = env.quick_deal_state(&deal);
    assert_eq!(d.status, DealStatus::Dealt);
    assert_eq!(d.version, QuickDeal::VERSION);
    assert_eq!(d.version, 1);
    let data = env.raw(&deal);
    assert_eq!(data.len(), 8 + QuickDeal::INIT_SPACE);
    assert_version_byte(&data, 1);
    assert_eq!(d.player_account, p.account());
    assert_eq!(d.card_set, card_set_pda(1));
    assert_eq!(env.player_account(&p).open_deals, 1);
    assert_eq!(env.player_account(&p).deal_seq, 1);
    // Recompute the draw from public data: seed slot hash, draw id and root.
    let seed = hashing::draw_seed(
        d.draw_id,
        d.seed_slot,
        &synthetic_slot_hash(d.seed_slot),
        &set.root(),
    );
    let mut probe = env.card_set(1);
    probe.used = vec![0; probe.used.len()];
    probe.used_count = 0;
    let expected: Vec<u32> = (0..MAX_DEAL_SIZE)
        .map(|i| {
            probe
                .draw_unused(hashing::draw_rand(&seed, i as u8))
                .unwrap()
        })
        .collect();
    assert_eq!(d.cards.to_vec(), expected);
    let s = env.card_set(1);
    assert_eq!(s.used_count, 5);
    for c in d.cards {
        assert!(s.used[(c / 8) as usize] & (1 << (c % 8)) != 0);
    }
}

#[test]
fn every_quick_card_is_dealt_once_until_the_set_is_exhausted() {
    let (mut env, _set, p) = setup(50);
    let mut seen = BTreeSet::new();
    for _ in 0..10 {
        let deal = env.deal(&p, 1);
        for c in env.quick_deal_state(&deal).cards {
            assert!(seen.insert(c), "card {c} dealt twice");
        }
    }
    assert_eq!(seen, (0..50).collect());
    assert_eq!(env.card_set(1).remaining(), 0);
    let relayer = env.relayer.insecure_clone();
    let i = env.quick_deal_ix(&p.session.pubkey(), &relayer.pubkey(), &p.account(), 1);
    assert_beagly_err(
        env.send(&[i], &relayer, &[&p.session]),
        BeaglyError::CardsExhausted,
    );
}

#[test]
fn draw_waits_for_the_seed_slot_and_runs_once() {
    let (mut env, _set, p) = setup(100);
    let relayer = env.relayer.insecure_clone();
    let i = env.quick_deal_ix(&p.session.pubkey(), &relayer.pubkey(), &p.account(), 1);
    ok(env.send(&[i], &relayer, &[&p.session]));
    let deal = quick_deal_pda(&p.account(), 0);
    let draw = env.quick_draw_ix(&deal, 1);
    assert_beagly_err(
        env.send(&[draw.clone()], &relayer, &[]),
        BeaglyError::SeedSlotNotReached,
    );
    env.advance_slots(1);
    // The seed slot is the current slot now; its hash is not in SlotHashes yet.
    assert_beagly_err(
        env.send(&[draw.clone()], &relayer, &[]),
        BeaglyError::SeedSlotNotReached,
    );
    env.advance_slots(1);
    ok(env.send(&[draw.clone()], &relayer, &[]));
    assert_beagly_err(
        env.send(&[draw], &relayer, &[]),
        BeaglyError::WrongDealStatus,
    );
}

#[test]
fn draw_rejects_a_fake_slot_hashes_account() {
    let (mut env, _set, p) = setup(100);
    let relayer = env.relayer.insecure_clone();
    let i = env.quick_deal_ix(&p.session.pubkey(), &relayer.pubkey(), &p.account(), 1);
    ok(env.send(&[i], &relayer, &[&p.session]));
    env.advance_slots(2);
    let mut draw = env.quick_draw_ix(&quick_deal_pda(&p.account(), 0), 1);
    draw.accounts[2].pubkey = config_pda();
    assert_err(env.send(&[draw], &relayer, &[]), 2012); // ConstraintAddress
}

#[test]
fn undrawn_deal_closes_only_after_its_seed_slot_expired() {
    let (mut env, _set, p) = setup(100);
    let relayer = env.relayer.insecure_clone();
    let i = env.quick_deal_ix(&p.session.pubkey(), &relayer.pubkey(), &p.account(), 1);
    ok(env.send(&[i], &relayer, &[&p.session]));
    let deal = quick_deal_pda(&p.account(), 0);
    env.advance_slots(10);
    let close = env.close_deal_ix(&p.session.pubkey(), &p, &deal);
    assert_beagly_err(
        env.send(&[close.clone()], &relayer, &[&p.session]),
        BeaglyError::DealNotClosable,
    );
    env.advance_slots(600);
    let draw = env.quick_draw_ix(&deal, 1);
    assert_beagly_err(
        env.send(&[draw], &relayer, &[]),
        BeaglyError::SeedSlotExpired,
    );
    ok(env.send(&[close], &relayer, &[&p.session]));
    assert!(!env.exists(&deal));
    assert_eq!(env.player_account(&p).open_deals, 0);
    assert_eq!(env.card_set(1).used_count, 0, "no card was burned");
}

#[test]
fn quick_deal_rejects_other_set_kinds() {
    let (mut env, _set, p) = setup(100);
    let practice = TestSet::with_rugs(2, 20, 10, 5);
    env.publish(&practice, CardSetKind::Practice);
    let relayer = env.relayer.insecure_clone();
    let i = env.quick_deal_ix(&p.session.pubkey(), &relayer.pubkey(), &p.account(), 2);
    assert_beagly_err(
        env.send(&[i], &relayer, &[&p.session]),
        BeaglyError::WrongCardSetKind,
    );
}

#[test]
fn quick_deal_needs_owner_or_live_session() {
    let (mut env, _set, p) = setup(100);
    let relayer = env.relayer.insecure_clone();
    let mallory = env.new_wallet();
    let i = env.quick_deal_ix(&mallory.pubkey(), &relayer.pubkey(), &p.account(), 1);
    assert_beagly_err(
        env.send(&[i], &relayer, &[&mallory]),
        BeaglyError::Unauthorized,
    );
    // The owner may always deal.
    let i = env.quick_deal_ix(&p.owner.pubkey(), &relayer.pubkey(), &p.account(), 1);
    ok(env.send(&[i], &relayer, &[&p.owner]));
    env.advance_time(24 * 3600);
    let i = env.quick_deal_ix(&p.session.pubkey(), &relayer.pubkey(), &p.account(), 1);
    assert_beagly_err(
        env.send(&[i], &relayer, &[&p.session]),
        BeaglyError::SessionExpired,
    );
}

#[test]
fn pause_blocks_quick_deals() {
    let (mut env, _set, p) = setup(100);
    env.set_pause(PAUSE_QUICK);
    let relayer = env.relayer.insecure_clone();
    let i = env.quick_deal_ix(&p.session.pubkey(), &relayer.pubkey(), &p.account(), 1);
    assert_beagly_err(env.send(&[i], &relayer, &[&p.session]), BeaglyError::Paused);
}

#[test]
fn deal_of_one_to_five_cards_draws_only_that_many() {
    let (mut env, set, p) = setup(100);
    for (k, count) in [1u8, 3, 5].into_iter().enumerate() {
        let used_before = env.card_set(1).used_count;
        let deal = env.deal_n(&p, 1, count);
        let d = env.quick_deal_state(&deal);
        assert_eq!(d.count, count);
        assert!(d.cards[count as usize..].iter().all(|c| *c == 0));
        assert_eq!(env.card_set(1).used_count, used_before + count as u32);
        // Card indices past `count` are not part of the deal.
        let relayer = env.relayer.insecure_clone();
        let i = env.predict_ix(&p.session.pubkey(), &p, &deal, 1, count, SIDE_RUG);
        if (count as usize) < MAX_DEAL_SIZE {
            assert_beagly_err(
                env.send(&[i], &relayer, &[&p.session]),
                BeaglyError::InvalidCardIndex,
            );
        }
        let truth = set.outcomes[d.cards[count as usize - 1] as usize];
        ok(env.predict_and_settle(&p, &deal, &set, count - 1, truth));
        assert_eq!(env.player_account(&p).deal_seq, k as u64 + 1);
    }
}

#[test]
fn deal_count_must_be_one_to_five_and_fit_the_set() {
    let (mut env, _set, p) = setup(7);
    let relayer = env.relayer.insecure_clone();
    for count in [0u8, MAX_DEAL_SIZE as u8 + 1] {
        let i = env.quick_deal_n_ix(
            &p.session.pubkey(),
            &relayer.pubkey(),
            &p.account(),
            1,
            count,
        );
        assert_beagly_err(
            env.send(&[i], &relayer, &[&p.session]),
            BeaglyError::InvalidParams,
        );
    }
    env.deal_n(&p, 1, 5);
    // 2 cards left: a deal of 3 does not fit, a deal of 2 does.
    let i = env.quick_deal_n_ix(&p.session.pubkey(), &relayer.pubkey(), &p.account(), 1, 3);
    assert_beagly_err(
        env.send(&[i], &relayer, &[&p.session]),
        BeaglyError::CardsExhausted,
    );
    env.deal_n(&p, 1, 2);
    assert_eq!(env.card_set(1).remaining(), 0);
}
