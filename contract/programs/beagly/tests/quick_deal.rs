mod common;

use std::collections::BTreeSet;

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
    let expected: Vec<u32> = (0..DEAL_SIZE)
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
