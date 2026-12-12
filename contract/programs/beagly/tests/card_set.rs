mod common;

use beagly::{hashing, state::*, BeaglyError};
use common::*;
use solana_signer::Signer;

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{:02x}", x)).collect()
}

/// Tree-builder golden vector, shared with packages/shared/src/hash.test.ts (`merkleTree`).
/// Three leaves leafHash(7, i, i % 2, meta=[1;32], salt=[4;32]) padded to depth 2.
#[test]
fn merkle_tree_golden_vector() {
    let leaves: Vec<[u8; 32]> = (0..3u32)
        .map(|i| hashing::leaf_hash(7, i, (i % 2) as u8, &[1u8; 32], &[4u8; 32]))
        .collect();
    let l1a = hashing::node_hash(&leaves[0], &leaves[1]);
    let l1b = hashing::node_hash(&leaves[2], &hashing::EMPTY_LEAF);
    let root = hashing::node_hash(&l1a, &l1b);
    assert_eq!(
        hashing::merkle_root_from_proof(leaves[2], 2, &[hashing::EMPTY_LEAF, l1a]),
        root
    );
    assert_eq!(
        hex(&root),
        "ed0a5798260298b8788226c9bf565c9f831be57b83dc611389277689b25666e6"
    );
}

#[test]
fn test_set_proofs_verify_against_root() {
    let set = TestSet::with_rugs(1, 37, 20, 6);
    for i in 0..set.len() {
        let r = set.reveal(i);
        let leaf = hashing::leaf_hash(1, i, r.outcome, &r.meta_hash, &r.salt);
        assert_eq!(
            hashing::merkle_root_from_proof(leaf, i, &r.proof),
            set.root()
        );
    }
}

#[test]
fn published_set_has_layout_version_zero_reserved_and_fixed_bitmap_offset() {
    let mut env = Env::new();
    for (id, kind) in [
        (1u32, CardSetKind::Practice),
        (2, CardSetKind::Quick),
        (3, CardSetKind::Royale),
    ] {
        let set = TestSet::with_rugs(id, 100, 60, 7);
        env.publish(&set, kind);
        let s = env.card_set(id);
        assert_eq!(s.version, CardSet::VERSION);
        assert_eq!(s.version, 1);
        assert_eq!(s._reserved, [0u8; CardSet::RESERVED]);
        let data = env.raw(&card_set_pda(id));
        let bitmap = CardSet::bitmap_len(kind, 100);
        assert_eq!(data.len(), 8 + CardSet::BASE_SPACE + bitmap);
        assert_version_byte(&data, 1);
        // The bitmap's length prefix sits right after the reserved bytes, at a fixed offset.
        let at = 8 + CardSet::BASE_SPACE - 4;
        assert_eq!(
            &data[at - CardSet::RESERVED..at],
            &[0u8; CardSet::RESERVED][..]
        );
        assert_eq!(
            u32::from_le_bytes(data[at..at + 4].try_into().unwrap()) as usize,
            bitmap
        );
    }
}

#[test]
fn authority_publishes_each_kind() {
    let mut env = Env::new();
    let admin = env.authority.insecure_clone();
    for (id, kind) in [
        (1u32, CardSetKind::Practice),
        (2, CardSetKind::Quick),
        (3, CardSetKind::Royale),
    ] {
        let set = TestSet::with_rugs(id, 100, 60, 7);
        let i = env.publish_ix(&admin.pubkey(), &set, kind, 6_000);
        ok(env.send(&[i], &admin, &[]));
        let s = env.card_set(id);
        assert_eq!(s.set_id, id);
        assert_eq!(s.kind, kind);
        assert_eq!(s.merkle_root, set.root());
        assert_eq!(s.leaf_count, 100);
        assert_eq!(s.depth, 7);
        assert_eq!(s.p_rug_bps, 6_000);
        assert_eq!(s.publisher, admin.pubkey());
        let stake = if kind == CardSetKind::Quick {
            QUICK_STAKE
        } else {
            0
        };
        assert_eq!(s.stake, stake);
        assert_eq!(s.used_count, 0);
        let expect_bitmap = if kind == CardSetKind::Practice { 0 } else { 13 };
        assert_eq!(s.used.len(), expect_bitmap);
        assert!(s.used.iter().all(|b| *b == 0));
    }
}

#[test]
fn publish_depth_14_with_16384_leaves() {
    let mut env = Env::new();
    // Only the account layout matters here; a zero root is fine.
    let auth = env.authority.insecure_clone();
    let i = ix(
        beagly::accounts::PublishCardSet {
            admin: auth.pubkey(),
            config: config_pda(),
            card_set: card_set_pda(9),
            system_program: SYSTEM_ID,
        },
        beagly::instruction::PublishCardSet {
            args: beagly::PublishCardSetArgs {
                set_id: 9,
                kind: CardSetKind::Quick,
                merkle_root: [0u8; 32],
                leaf_count: MAX_LEAVES,
                depth: MAX_DEPTH,
                p_rug_bps: 6_000,
                rule_version: 1,
                stake: USDC,
            },
        },
    );
    ok(env.send(&[i], &auth, &[]));
    assert_eq!(env.card_set(9).used.len(), 2048);
}

#[test]
fn non_admin_cannot_publish() {
    let mut env = Env::new();
    let mallory = env.new_wallet();
    let set = TestSet::with_rugs(1, 10, 5, 4);
    let i = env.publish_ix(&mallory.pubkey(), &set, CardSetKind::Quick, 5_000);
    assert_beagly_err(env.send(&[i], &mallory, &[]), BeaglyError::Unauthorized);
}

/// Whoever publishes a Quick set knows its answers and picks `p_rug_bps`, which the program
/// cannot check against the leaves; an admin that is not the Config authority could otherwise
/// publish a set that pays ~19x on the side it knows. Only the authority publishes.
#[test]
fn admin_that_is_not_the_authority_cannot_publish() {
    let mut env = Env::new();
    let admin = env.new_wallet();
    env.add_admin(&admin.pubkey());
    for (id, kind) in [
        (1u32, CardSetKind::Practice),
        (2, CardSetKind::Quick),
        (3, CardSetKind::Royale),
    ] {
        let set = TestSet::with_rugs(id, 10, 5, 4);
        let i = env.publish_ix(&admin.pubkey(), &set, kind, 5_000);
        assert_beagly_err(env.send(&[i], &admin, &[]), BeaglyError::Unauthorized);
        assert!(!env.exists(&card_set_pda(id)));
    }
}

#[test]
fn publish_rejects_bad_parameters() {
    let mut env = Env::new();
    let auth = env.authority.insecure_clone();
    let mk_staked = |env: &Env,
                     set_id: u32,
                     kind: CardSetKind,
                     leaf_count: u32,
                     depth: u8,
                     p: u16,
                     stake: u64| {
        ix(
            beagly::accounts::PublishCardSet {
                admin: env.authority.pubkey(),
                config: config_pda(),
                card_set: card_set_pda(set_id),
                system_program: SYSTEM_ID,
            },
            beagly::instruction::PublishCardSet {
                args: beagly::PublishCardSetArgs {
                    set_id,
                    kind,
                    merkle_root: [1u8; 32],
                    leaf_count,
                    depth,
                    p_rug_bps: p,
                    rule_version: 1,
                    stake,
                },
            },
        )
    };
    let mk = |env: &Env, set_id: u32, kind: CardSetKind, leaf_count: u32, depth: u8, p: u16| {
        let stake = if kind == CardSetKind::Quick { USDC } else { 0 };
        mk_staked(env, set_id, kind, leaf_count, depth, p, stake)
    };
    let cases = [
        mk(&env, 1, CardSetKind::Quick, 0, 4, 5_000),  // empty
        mk(&env, 2, CardSetKind::Quick, 17, 4, 5_000), // 2^4 < 17
        mk(&env, 3, CardSetKind::Practice, 10, 15, 5_000), // depth > 14
        mk(&env, 4, CardSetKind::Quick, 10, 4, 100),   // p_rug too small for Quick
        mk(&env, 5, CardSetKind::Quick, 10, 4, 9_900), // p_rug too large for Quick
        mk(&env, 6, CardSetKind::Royale, 10, 4, 10_001), // > 100%
        mk_staked(&env, 8, CardSetKind::Quick, 10, 4, 5_000, 0), // Quick needs a stake
        mk_staked(&env, 9, CardSetKind::Royale, 10, 4, 5_000, USDC), // only Quick has one
    ];
    for i in cases {
        assert_beagly_err(env.send(&[i], &auth, &[]), BeaglyError::InvalidCardSet);
    }
    // The same set id cannot be published twice (the root is immutable).
    ok(env.send(&[mk(&env, 7, CardSetKind::Quick, 10, 4, 5_000)], &auth, &[]));
    assert!(env
        .send(&[mk(&env, 7, CardSetKind::Quick, 10, 4, 6_000)], &auth, &[])
        .is_err());
    assert_eq!(env.card_set(7).p_rug_bps, 5_000);
}

#[test]
fn authority_changes_quick_stake() {
    let mut env = Env::new();
    let quick = TestSet::with_rugs(1, 10, 5, 4);
    env.publish(&quick, CardSetKind::Quick);
    let admin = env.authority.insecure_clone();
    let i = env.set_stake_ix(&admin.pubkey(), 1, 3 * USDC);
    let m = ok(env.send(&[i], &admin, &[]));
    assert_eq!(env.card_set(1).stake, 3 * USDC);
    let ev: Vec<beagly::CardSetStakeUpdated> = events(&m.logs);
    assert_eq!((ev[0].set_id, ev[0].stake), (1, 3 * USDC));
}

#[test]
fn set_stake_rejects_non_admin_zero_and_other_kinds() {
    let mut env = Env::new();
    env.publish(&TestSet::with_rugs(1, 10, 5, 4), CardSetKind::Quick);
    env.publish(&TestSet::with_rugs(2, 10, 5, 4), CardSetKind::Royale);
    let auth = env.authority.insecure_clone();
    let mallory = env.new_wallet();
    let i = env.set_stake_ix(&mallory.pubkey(), 1, USDC);
    assert_beagly_err(env.send(&[i], &mallory, &[]), BeaglyError::Unauthorized);
    let i = env.set_stake_ix(&auth.pubkey(), 1, 0);
    assert_beagly_err(env.send(&[i], &auth, &[]), BeaglyError::InvalidParams);
    let i = env.set_stake_ix(&auth.pubkey(), 2, USDC);
    assert_beagly_err(env.send(&[i], &auth, &[]), BeaglyError::WrongCardSetKind);
    assert_eq!(env.card_set(1).stake, QUICK_STAKE);
}

#[test]
fn admin_that_is_not_the_authority_cannot_change_a_stake() {
    let mut env = Env::new();
    env.publish(&TestSet::with_rugs(1, 10, 5, 4), CardSetKind::Quick);
    let admin = env.new_wallet();
    env.add_admin(&admin.pubkey());
    let i = env.set_stake_ix(&admin.pubkey(), 1, 50 * USDC);
    assert_beagly_err(env.send(&[i], &admin, &[]), BeaglyError::Unauthorized);
    assert_eq!(env.card_set(1).stake, QUICK_STAKE);
}
