mod common;

use beagly::BeaglyError;
use common::*;
use solana_keypair::Keypair;
use solana_signer::Signer;

#[test]
fn admin_funds_house() {
    let mut env = Env::new();
    let admin = env.new_wallet();
    env.add_admin(&admin.pubkey());
    let t = env.token_account(&admin.pubkey(), 500 * USDC);
    let i = env.fund_house_ix(&admin.pubkey(), &t, 300 * USDC);
    ok(env.send(&[i], &admin, &[]));
    assert_eq!(env.token_balance(&house_token_pda()), 300 * USDC);
    assert_eq!(env.token_balance(&t), 200 * USDC);
    assert_eq!(env.house().total_funded, 300 * USDC);
}

#[test]
fn non_admin_cannot_fund_house() {
    let mut env = Env::new();
    let mallory = env.new_wallet();
    let t = env.token_account(&mallory.pubkey(), 5 * USDC);
    let i = env.fund_house_ix(&mallory.pubkey(), &t, USDC);
    assert_beagly_err(env.send(&[i], &mallory, &[]), BeaglyError::Unauthorized);
}

#[test]
fn authority_withdraws_free_house_balance() {
    let mut env = Env::new();
    env.fund_house(100 * USDC);
    let auth = env.authority.insecure_clone();
    let dest = env.token_account(&Keypair::new().pubkey(), 0);
    let i = env.withdraw_house_ix(&auth.pubkey(), &dest, 100 * USDC + 1);
    assert_beagly_err(
        env.send(&[i], &auth, &[]),
        BeaglyError::InsufficientHouseFunds,
    );
    let i = env.withdraw_house_ix(&auth.pubkey(), &dest, 40 * USDC);
    ok(env.send(&[i], &auth, &[]));
    assert_eq!(env.token_balance(&dest), 40 * USDC);
    assert_eq!(env.token_balance(&house_token_pda()), 60 * USDC);
    assert_eq!(env.house().total_withdrawn, 40 * USDC);
}

#[test]
fn only_authority_withdraws_house() {
    let mut env = Env::new();
    env.fund_house(100 * USDC);
    let admin = env.new_wallet();
    env.add_admin(&admin.pubkey());
    let dest = env.token_account(&admin.pubkey(), 0);
    for s in [admin.insecure_clone(), env.new_wallet()] {
        let i = env.withdraw_house_ix(&s.pubkey(), &dest, USDC);
        assert_beagly_err(env.send(&[i], &s, &[]), BeaglyError::Unauthorized);
    }
}
