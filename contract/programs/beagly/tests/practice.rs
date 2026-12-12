mod common;

use beagly::{constants::*, state::*, BeaglyError, CardRevealed};
use common::*;
use solana_signer::Signer;

#[test]
fn anyone_reveals_practice_cards_repeatedly() {
    let mut env = Env::new();
    let set = TestSet::with_rugs(1, 40, 25, 6);
    env.publish(&set, CardSetKind::Practice);
    let anyone = env.new_wallet();
    for i in [0u32, 7, 39, 7] {
        let m = ok(env.send(&[env.reveal_card_ix(1, &set.reveal(i))], &anyone, &[]));
        let ev: Vec<CardRevealed> = events(&m.logs);
        assert_eq!(ev.len(), 1);
        assert_eq!(ev[0].set_id, 1);
        assert_eq!(ev[0].leaf_index, i);
        assert_eq!(ev[0].outcome, set.outcomes[i as usize]);
        assert_eq!(ev[0].meta_hash, set.metas[i as usize]);
    }
}

#[test]
fn wrong_reveals_are_rejected() {
    let mut env = Env::new();
    let set = TestSet::with_rugs(1, 40, 25, 6);
    env.publish(&set, CardSetKind::Practice);
    let p = env.new_wallet();
    let good = set.reveal(3);

    let mut r = good.clone();
    r.outcome ^= 1; // flipped outcome
    assert_beagly_err(
        env.send(&[env.reveal_card_ix(1, &r)], &p, &[]),
        BeaglyError::CommitmentMismatch,
    );
    let mut r = good.clone();
    r.salt[0] ^= 1;
    assert_beagly_err(
        env.send(&[env.reveal_card_ix(1, &r)], &p, &[]),
        BeaglyError::CommitmentMismatch,
    );
    let mut r = good.clone();
    r.meta_hash[31] ^= 1;
    assert_beagly_err(
        env.send(&[env.reveal_card_ix(1, &r)], &p, &[]),
        BeaglyError::CommitmentMismatch,
    );
    let mut r = good.clone();
    r.proof[2][0] ^= 1;
    assert_beagly_err(
        env.send(&[env.reveal_card_ix(1, &r)], &p, &[]),
        BeaglyError::CommitmentMismatch,
    );
    let mut r = good.clone();
    r.leaf_index = 4; // proof belongs to leaf 3
    assert_beagly_err(
        env.send(&[env.reveal_card_ix(1, &r)], &p, &[]),
        BeaglyError::CommitmentMismatch,
    );
    let mut r = good.clone();
    r.proof.pop();
    assert_beagly_err(
        env.send(&[env.reveal_card_ix(1, &r)], &p, &[]),
        BeaglyError::InvalidProofLength,
    );
    let mut r = good.clone();
    r.outcome = 2;
    assert_beagly_err(
        env.send(&[env.reveal_card_ix(1, &r)], &p, &[]),
        BeaglyError::InvalidOutcome,
    );
    let mut r = good.clone();
    r.leaf_index = 40; // padding slot
    assert_beagly_err(
        env.send(&[env.reveal_card_ix(1, &r)], &p, &[]),
        BeaglyError::InvalidCardIndex,
    );
}

#[test]
fn reveal_card_only_for_practice_sets() {
    let mut env = Env::new();
    let set = TestSet::with_rugs(2, 20, 12, 5);
    env.publish(&set, CardSetKind::Quick);
    let p = env.new_wallet();
    assert_beagly_err(
        env.send(&[env.reveal_card_ix(2, &set.reveal(0))], &p, &[]),
        BeaglyError::WrongCardSetKind,
    );
}

#[test]
fn pause_blocks_practice() {
    let mut env = Env::new();
    let set = TestSet::with_rugs(1, 8, 4, 3);
    env.publish(&set, CardSetKind::Practice);
    env.set_pause(PAUSE_PRACTICE);
    let p = env.new_wallet();
    assert_beagly_err(
        env.send(&[env.reveal_card_ix(1, &set.reveal(0))], &p, &[]),
        BeaglyError::Paused,
    );
    // Pausing another mode does not affect Practice.
    env.set_pause(PAUSE_QUICK | PAUSE_ROYALE);
    ok(env.send(&[env.reveal_card_ix(1, &set.reveal(0))], &p, &[]));
}

/// Nothing onchain depends on outcomes before a reveal: two sets that differ only in their
/// outcomes publish byte-identical accounts apart from the root, and reveal changes no state.
#[test]
fn outcome_not_readable_before_reveal() {
    let mut env = Env::new();
    let a = TestSet::new(1, vec![SIDE_RUG; 16], 4);
    let b = TestSet::new(2, vec![SIDE_RUN; 16], 4);
    let auth = env.authority.insecure_clone();
    let ma = ok(env.send(
        &[env.publish_ix(&auth.pubkey(), &a, CardSetKind::Practice, 5_000)],
        &auth,
        &[],
    ));
    let mb = ok(env.send(
        &[env.publish_ix(&auth.pubkey(), &b, CardSetKind::Practice, 5_000)],
        &auth,
        &[],
    ));
    let (sa, sb) = (env.card_set(1), env.card_set(2));
    assert_ne!(sa.merkle_root, sb.merkle_root);
    let strip = |s: &CardSet| {
        (
            s.kind,
            s.leaf_count,
            s.depth,
            s.p_rug_bps,
            s.used.clone(),
            s.used_count,
        )
    };
    assert_eq!(strip(&sa), strip(&sb));
    // Publishing emits only the commitment.
    assert!(
        events::<CardRevealed>(&ma.logs).is_empty() && events::<CardRevealed>(&mb.logs).is_empty()
    );
    let before = env.svm.get_account(&card_set_pda(1)).unwrap().data;
    let p = env.new_wallet();
    ok(env.send(&[env.reveal_card_ix(1, &a.reveal(5))], &p, &[]));
    assert_eq!(env.svm.get_account(&card_set_pda(1)).unwrap().data, before);
}

#[test]
fn reveal_compute_units_at_depth_14() {
    let mut env = Env::new();
    let set = TestSet::with_rugs(14, 16_384, 9_000, 14);
    env.publish(&set, CardSetKind::Practice);
    let p = env.new_wallet();
    let m = ok(env.send(&[env.reveal_card_ix(14, &set.reveal(12_345))], &p, &[]));
    println!("CU reveal_card depth 14: {}", m.compute_units_consumed);
    assert!(m.compute_units_consumed < 200_000);
}
