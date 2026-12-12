mod common;

use anchor_lang::Space;
use beagly::BeaglyError;
use common::*;
use solana_keypair::Keypair;
use solana_signer::Signer;

#[test]
fn deposit_and_set_session_in_one_transaction() {
    let mut env = Env::new();
    let relayer_before = env.svm.get_balance(&env.relayer.pubkey()).unwrap();
    let p = env.player(100 * USDC, 40 * USDC, 25 * USDC);
    let a = env.player_account(&p);
    assert_eq!(a.owner, p.owner.pubkey());
    assert_eq!(a.balance, 40 * USDC);
    assert_eq!(a.session_key, p.session.pubkey());
    assert_eq!(a.session_limit, 25 * USDC);
    assert_eq!(a.session_spent, 0);
    assert_eq!(a.session_expiry, env.now() + 24 * 3600);
    assert_eq!(a.rent_payer, env.relayer.pubkey());
    assert_eq!(env.token_balance(&p.token), 60 * USDC);
    assert_eq!(env.token_balance(&pool_token_pda()), 40 * USDC);
    // The relayer paid fees and rent; the player's SOL is untouched.
    assert!(env.svm.get_balance(&env.relayer.pubkey()).unwrap() < relayer_before);
    assert_eq!(
        env.svm.get_balance(&p.owner.pubkey()).unwrap(),
        10_000_000_000
    );
}

#[test]
fn first_deposit_sets_layout_version_and_zero_reserved() {
    let mut env = Env::new();
    let p = env.player(100 * USDC, 40 * USDC, 25 * USDC);
    let a = env.player_account(&p);
    assert_eq!(a.version, PlayerAccount::VERSION);
    assert_eq!(a.version, 1);
    assert_eq!(a._reserved, [0u8; PlayerAccount::RESERVED]);
    let data = env.raw(&p.account());
    assert_eq!(data.len(), 8 + PlayerAccount::INIT_SPACE);
    assert_version_byte(&data, 1);
    // A later deposit reuses the account and keeps the version.
    let owner = p.owner.insecure_clone();
    let i = env.deposit_ix(&owner.pubkey(), &owner.pubkey(), &p.token, USDC);
    ok(env.send(&[i], &owner, &[]));
    let a = env.player_account(&p);
    assert_eq!(a.version, 1);
    assert_eq!(a._reserved, [0u8; PlayerAccount::RESERVED]);
}

#[test]
fn second_deposit_adds_to_balance() {
    let mut env = Env::new();
    let p = env.player(100 * USDC, 10 * USDC, USDC);
    let owner = p.owner.insecure_clone();
    let i = env.deposit_ix(&owner.pubkey(), &owner.pubkey(), &p.token, 15 * USDC);
    ok(env.send(&[i], &owner, &[]));
    let a = env.player_account(&p);
    assert_eq!(a.balance, 25 * USDC);
    assert_eq!(a.rent_payer, env.relayer.pubkey(), "first payer kept");
    assert_eq!(env.token_balance(&pool_token_pda()), 25 * USDC);
}

#[test]
fn owner_withdraws() {
    let mut env = Env::new();
    let p = env.player(100 * USDC, 40 * USDC, USDC);
    let owner = p.owner.insecure_clone();
    let i = env.withdraw_ix(&owner.pubkey(), &p.account(), &p.token, 15 * USDC);
    ok(env.send(&[i], &owner, &[]));
    assert_eq!(env.player_account(&p).balance, 25 * USDC);
    assert_eq!(env.token_balance(&p.token), 75 * USDC);
    assert_eq!(env.token_balance(&pool_token_pda()), 25 * USDC);
    // Withdraw to another token account of the same mint also works when the owner signs.
    let other = env.token_account(&Keypair::new().pubkey(), 0);
    let i = env.withdraw_ix(&owner.pubkey(), &p.account(), &other, 25 * USDC);
    ok(env.send(&[i], &owner, &[]));
    assert_eq!(env.player_account(&p).balance, 0);
    assert_eq!(env.token_balance(&other), 25 * USDC);
}

#[test]
fn withdraw_more_than_balance_fails() {
    let mut env = Env::new();
    let p = env.player(100 * USDC, 40 * USDC, USDC);
    let owner = p.owner.insecure_clone();
    let i = env.withdraw_ix(&owner.pubkey(), &p.account(), &p.token, 40 * USDC + 1);
    assert_beagly_err(
        env.send(&[i], &owner, &[]),
        BeaglyError::InsufficientBalance,
    );
    let i = env.withdraw_ix(&owner.pubkey(), &p.account(), &p.token, 0);
    assert_beagly_err(env.send(&[i], &owner, &[]), BeaglyError::ZeroAmount);
}

#[test]
fn session_key_cannot_withdraw() {
    let mut env = Env::new();
    let p = env.player(100 * USDC, 40 * USDC, 40 * USDC);
    let session = p.session.insecure_clone();
    env.svm.airdrop(&session.pubkey(), 1_000_000_000).unwrap();
    let thief_token = env.token_account(&session.pubkey(), 0);
    // Session key signs as "owner" for the real player account: the PDA does not match.
    let i = env.withdraw_ix(&session.pubkey(), &p.account(), &thief_token, USDC);
    assert_err(env.send(&[i], &session, &[]), 2006); // ConstraintSeeds
                                                     // Session key cannot move or rotate the session either.
    let i = ix(
        beagly::accounts::OwnerOnly {
            owner: session.pubkey(),
            player_account: p.account(),
        },
        beagly::instruction::RevokeSession {},
    );
    assert_err(env.send(&[i], &session, &[]), 2006);
    assert_eq!(env.player_account(&p).balance, 40 * USDC);
    assert_eq!(env.token_balance(&thief_token), 0);
}

#[test]
fn another_wallet_cannot_withdraw() {
    let mut env = Env::new();
    let p = env.player(100 * USDC, 40 * USDC, USDC);
    let mallory = env.new_wallet();
    let i = env.withdraw_ix(&mallory.pubkey(), &p.account(), &p.token, USDC);
    assert_err(env.send(&[i], &mallory, &[]), 2006);
}

#[test]
fn set_session_validates_parameters() {
    let mut env = Env::new();
    let p = env.player(10 * USDC, 5 * USDC, USDC);
    let owner = p.owner.insecure_clone();
    let now = env.now();
    let k = Keypair::new().pubkey();
    for (key, exp) in [
        (k, now),                     // already expired
        (k, now + 7 * 24 * 3600 + 1), // longer than the max
        (owner.pubkey(), now + 60),   // owner as its own session
        (anchor_lang::prelude::Pubkey::default(), now + 60),
    ] {
        let i = env.set_session_ix(&owner.pubkey(), &key, exp, USDC);
        assert_beagly_err(env.send(&[i], &owner, &[]), BeaglyError::InvalidSession);
    }
    let i = env.set_session_ix(&owner.pubkey(), &k, now + 60, 3 * USDC);
    ok(env.send(&[i], &owner, &[]));
    let a = env.player_account(&p);
    assert_eq!(
        (a.session_key, a.session_limit, a.session_spent),
        (k, 3 * USDC, 0)
    );
}

#[test]
fn revoke_session_clears_it() {
    let mut env = Env::new();
    let p = env.player(10 * USDC, 5 * USDC, USDC);
    let owner = p.owner.insecure_clone();
    let i = env.owner_ix(&owner.pubkey(), beagly::instruction::RevokeSession {});
    ok(env.send(&[i], &owner, &[]));
    let a = env.player_account(&p);
    assert_eq!(a.session_key, anchor_lang::prelude::Pubkey::default());
    assert_eq!(a.session_limit, 0);
}

#[test]
fn zero_deposit_rejected() {
    let mut env = Env::new();
    let owner = env.new_wallet();
    let token = env.token_account(&owner.pubkey(), USDC);
    let i = env.deposit_ix(&owner.pubkey(), &owner.pubkey(), &token, 0);
    assert_beagly_err(env.send(&[i], &owner, &[]), BeaglyError::ZeroAmount);
}

#[test]
fn deposit_from_someone_elses_token_account_fails() {
    let mut env = Env::new();
    let victim = env.new_wallet();
    let victim_token = env.token_account(&victim.pubkey(), 50 * USDC);
    let mallory = env.new_wallet();
    let i = env.deposit_ix(&mallory.pubkey(), &mallory.pubkey(), &victim_token, USDC);
    assert_err(env.send(&[i], &mallory, &[]), 2015); // ConstraintTokenOwner
    assert_eq!(env.token_balance(&victim_token), 50 * USDC);
}

#[test]
fn close_player_account_returns_rent_to_payer() {
    let mut env = Env::new();
    let p = env.player(10 * USDC, 5 * USDC, USDC);
    let owner = p.owner.insecure_clone();
    let close = |env: &Env| {
        ix(
            beagly::accounts::ClosePlayerAccount {
                owner: owner.pubkey(),
                player_account: p.account(),
                rent_payer: env.relayer.pubkey(),
            },
            beagly::instruction::ClosePlayerAccount {},
        )
    };
    let i = close(&env);
    assert_beagly_err(env.send(&[i], &owner, &[]), BeaglyError::PlayerAccountInUse);
    let i = env.withdraw_ix(&owner.pubkey(), &p.account(), &p.token, 5 * USDC);
    ok(env.send(&[i], &owner, &[]));
    let before = env.svm.get_balance(&env.relayer.pubkey()).unwrap();
    let i = close(&env);
    ok(env.send(&[i], &owner, &[]));
    assert!(!env.exists(&p.account()));
    assert!(env.svm.get_balance(&env.relayer.pubkey()).unwrap() > before);
}
