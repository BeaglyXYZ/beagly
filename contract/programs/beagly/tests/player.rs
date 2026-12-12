mod common;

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
