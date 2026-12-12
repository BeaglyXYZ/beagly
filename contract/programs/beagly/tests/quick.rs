mod common;

use beagly::{constants::*, state::*, BeaglyError, QuickPredicted, QuickSettled};
use common::*;
use solana_keypair::Keypair;
use solana_signer::Signer;

/// House 1,000 tUSDC (1% cap = 10), a 100-card 60:40 Quick set with a fixed stake of `stake`,
/// one player with 100 deposited.
fn setup_with_stake(stake: u64) -> (Env, TestSet, Player) {
    let mut env = Env::new();
    env.fund_house(1_000 * USDC);
    let set = TestSet::with_rugs(1, 100, 60, 7);
    env.publish_quick(&set, stake);
    let p = env.player(200 * USDC, 100 * USDC, 100 * USDC);
    (env, set, p)
}

fn setup() -> (Env, TestSet, Player) {
    setup_with_stake(QUICK_STAKE)
}

fn outcome_of(env: &Env, set: &TestSet, deal: &anchor_lang::prelude::Pubkey, i: u8) -> u8 {
    set.outcomes[env.quick_deal_state(deal).cards[i as usize] as usize]
}

fn total_tokens(env: &Env) -> u64 {
    env.token_balance(&pool_token_pda()) + env.token_balance(&house_token_pda())
}

#[test]
fn multiplier_is_one_minus_edge_over_side_share() {
    // m_RUG = 0.97 / 0.6, m_RUN = 0.97 / 0.4 (docs/design/game-modes.md §1).
    assert_eq!(
        quick_payout(10 * USDC, SIDE_RUG, 6_000, 300).unwrap(),
        16_166_666
    );
    assert_eq!(
        quick_payout(10 * USDC, SIDE_RUN, 6_000, 300).unwrap(),
        24_250_000
    );
    assert_eq!(
        quick_payout(10 * USDC, SIDE_RUN, 5_000, 0).unwrap(),
        20 * USDC
    );
    assert!(
        quick_payout(u64::MAX, SIDE_RUN, 500, 0).is_err(),
        "overflow is an error"
    );
}

/// Program-level test: `quick_predict` and `quick_settle` are accepted in one transaction. This
/// is NOT the app flow: a client holding the reveal would know the answer before predicting. The
/// live flow is two transactions, the predict signed by the session key, then the settle sent by
/// the relayer / sweeper.
#[test]
fn right_prediction_settles_in_one_tx_signed_by_session_with_relayer_paying() {
    let stake = 4 * USDC;
    let (mut env, set, p) = setup_with_stake(stake);
    let deal = env.deal(&p, 1);
    let tokens = total_tokens(&env);
    let truth = outcome_of(&env, &set, &deal, 0);
    let payout = quick_payout(stake, truth, set.p_rug_bps(), 300).unwrap();
    let session_sol = env.svm.get_balance(&p.session.pubkey()).unwrap_or(0);
    let m = ok(env.predict_and_settle(&p, &deal, &set, 0, truth));
    println!(
        "CU quick_predict + quick_settle (depth 7): {}",
        m.compute_units_consumed
    );
    let a = env.player_account(&p);
    assert_eq!(a.balance, 100 * USDC - stake + payout);
    assert_eq!(a.session_spent, stake);
    assert_eq!(
        env.svm.get_balance(&p.session.pubkey()).unwrap_or(0),
        session_sol,
        "session key pays nothing"
    );
    let h = env.house();
    assert_eq!(h.reserved_liability, 0);
    assert_eq!(h.total_paid, payout - stake);
    assert_eq!((h.predictions, h.player_wins, h.player_losses), (1, 1, 0));
    assert_eq!(
        env.token_balance(&house_token_pda()),
        1_000 * USDC - (payout - stake)
    );
    assert_eq!(total_tokens(&env), tokens, "tokens are conserved");
    let ev: Vec<QuickSettled> = events(&m.logs);
    assert_eq!(ev.len(), 1);
    assert_eq!(
        (ev[0].outcome, ev[0].side, ev[0].credited, ev[0].timeout),
        (truth, truth, payout, false)
    );
}

#[test]
fn wrong_prediction_moves_the_stake_to_the_house() {
    let (mut env, set, p) = setup_with_stake(3 * USDC);
    let deal = env.deal(&p, 1);
    let truth = outcome_of(&env, &set, &deal, 2);
    ok(env.predict_and_settle(&p, &deal, &set, 2, truth ^ 1));
    assert_eq!(env.player_account(&p).balance, 97 * USDC);
    assert_eq!(env.token_balance(&house_token_pda()), 1_003 * USDC);
    assert_eq!(env.token_balance(&pool_token_pda()), 97 * USDC);
    let h = env.house();
    assert_eq!(
        (h.total_won, h.player_losses, h.reserved_liability),
        (3 * USDC, 1, 0)
    );
}

/// Plays every card of a 60:40 set with one side. Return = (1 − h) of stake for either side, so
/// any mix of sides (a random predictor) has EV = −h.
#[test]
fn random_predictor_ev_is_minus_house_edge() {
    for side in [SIDE_RUG, SIDE_RUN] {
        let (mut env, set, p) = setup();
        let stake = QUICK_STAKE;
        let mut credited = 0u64;
        for _ in 0..20 {
            let deal = env.deal(&p, 1);
            for i in 0..5u8 {
                let m = ok(env.predict_and_settle(&p, &deal, &set, i, side));
                credited += events::<QuickSettled>(&m.logs)[0].credited;
            }
        }
        let staked = 100 * stake;
        // Exactly 0.97 × staked up to rounding down of each payout (< 1 base unit per card).
        let expected = staked * 97 / 100;
        assert!(
            credited <= expected && expected - credited < 100,
            "side {side}: {credited} vs {expected}"
        );
        let a = env.player_account(&p);
        assert_eq!(a.balance, 100 * USDC - staked + credited);
        let h = env.house();
        assert_eq!(h.reserved_liability, 0);
        assert_eq!(
            h.total_won as i128 - h.total_paid as i128,
            (staked - credited) as i128,
            "house PnL = player loss"
        );
        assert_eq!(env.card_set(1).remaining(), 0);
    }
}

#[test]
fn liability_cap_is_one_percent_of_free_vault() {
    // RUN pays 2.425x: profit = 1.425 × stake. 1% of 1,000 = 10 → max stake ≈ 7.017.
    let (mut env, _set, p) = setup_with_stake(7_020_000);
    let s = p.session.insecure_clone();
    let relayer = env.relayer.insecure_clone();
    let deal = env.deal(&p, 1);
    let i = env.predict_ix(&s.pubkey(), &p, &deal, 1, 0, SIDE_RUN);
    assert_beagly_err(
        env.send(&[i], &relayer, &[&s]),
        BeaglyError::LiabilityCapExceeded,
    );
    // A stake change applies to deals requested afterwards.
    env.set_stake(1, 7 * USDC);
    let deal = env.deal(&p, 1);
    assert_eq!(env.quick_deal_state(&deal).stake, 7 * USDC);
    let i = env.predict_ix(&s.pubkey(), &p, &deal, 1, 0, SIDE_RUN);
    ok(env.send(&[i], &relayer, &[&s]));
    assert_eq!(env.house().reserved_liability, 9_975_000);
    // The reservation shrinks the free vault: 1% of (1,000 − 9.975) = 9.90025 < 9.975.
    let i = env.predict_ix(&s.pubkey(), &p, &deal, 1, 1, SIDE_RUN);
    assert_beagly_err(
        env.send(&[i], &relayer, &[&s]),
        BeaglyError::LiabilityCapExceeded,
    );
    env.set_stake(1, 6 * USDC);
    let deal = env.deal(&p, 1);
    let i = env.predict_ix(&s.pubkey(), &p, &deal, 1, 0, SIDE_RUN);
    ok(env.send(&[i], &relayer, &[&s]));
    // The authority can never withdraw reserved funds.
    let reserved = env.house().reserved_liability;
    let auth = env.authority.insecure_clone();
    let dest = env.token_account(&auth.pubkey(), 0);
    let i = env.withdraw_house_ix(&auth.pubkey(), &dest, 1_000 * USDC - reserved + 1);
    assert_beagly_err(
        env.send(&[i], &auth, &[]),
        BeaglyError::InsufficientHouseFunds,
    );
    let i = env.withdraw_house_ix(&auth.pubkey(), &dest, 1_000 * USDC - reserved);
    ok(env.send(&[i], &auth, &[]));
}

#[test]
fn stake_is_snapshotted_when_the_deal_is_requested() {
    let (mut env, set, p) = setup_with_stake(2 * USDC);
    let deal = env.deal(&p, 1);
    env.set_stake(1, 5 * USDC);
    let truth = outcome_of(&env, &set, &deal, 0);
    ok(env.predict_and_settle(&p, &deal, &set, 0, truth ^ 1));
    assert_eq!(env.player_account(&p).balance, 98 * USDC);
    let deal = env.deal(&p, 1);
    let truth = outcome_of(&env, &set, &deal, 0);
    ok(env.predict_and_settle(&p, &deal, &set, 0, truth ^ 1));
    assert_eq!(env.player_account(&p).balance, 93 * USDC);
}

#[test]
fn predict_validates_inputs() {
    let (mut env, _set, p) = setup();
    let deal = env.deal(&p, 1);
    let s = p.session.insecure_clone();
    let r = env.relayer.insecure_clone();
    let try_predict = |env: &mut Env, i: u8, side: u8| {
        let ix = env.predict_ix(&s.pubkey(), &p, &deal, 1, i, side);
        env.send(&[ix], &r, &[&s])
    };
    assert_beagly_err(try_predict(&mut env, 0, 2), BeaglyError::InvalidOutcome);
    assert_beagly_err(
        try_predict(&mut env, 5, SIDE_RUG),
        BeaglyError::InvalidCardIndex,
    );
    ok(try_predict(&mut env, 0, SIDE_RUG));
    assert_beagly_err(
        try_predict(&mut env, 0, SIDE_RUN),
        BeaglyError::AlreadyPredicted,
    );
}

#[test]
fn predict_needs_balance_and_a_drawn_deal() {
    let mut env = Env::new();
    env.fund_house(1_000 * USDC);
    env.publish(&TestSet::with_rugs(1, 100, 60, 7), CardSetKind::Quick);
    // 1.5 deposited, fixed stake 1: one prediction fits, the second does not.
    let p = env.player(200 * USDC, 3 * USDC / 2, 100 * USDC);
    let relayer = env.relayer.insecure_clone();
    let s = p.session.insecure_clone();
    let i = env.quick_deal_ix(&s.pubkey(), &relayer.pubkey(), &p.account(), 1);
    ok(env.send(&[i], &relayer, &[&s]));
    let undrawn = quick_deal_pda(&p.account(), 0);
    let i = env.predict_ix(&s.pubkey(), &p, &undrawn, 1, 0, SIDE_RUG);
    assert_beagly_err(
        env.send(&[i], &relayer, &[&s]),
        BeaglyError::WrongDealStatus,
    );
    let deal = env.deal(&p, 1);
    // The owner signs (no session limit) but the balance runs out.
    let o = p.owner.insecure_clone();
    let i = env.predict_ix(&o.pubkey(), &p, &deal, 1, 0, SIDE_RUG);
    ok(env.send(&[i], &relayer, &[&o]));
    let i = env.predict_ix(&o.pubkey(), &p, &deal, 1, 1, SIDE_RUG);
    assert_beagly_err(
        env.send(&[i], &relayer, &[&o]),
        BeaglyError::InsufficientBalance,
    );
}

#[test]
fn expired_or_over_limit_session_is_rejected() {
    let (mut env, set, p) = setup();
    let deal = env.deal(&p, 1);
    let owner = p.owner.insecure_clone();
    // Lower the session limit to 2.5: two predictions of 1 fit, a third does not.
    let exp = env.now() + 3600;
    let i = env.set_session_ix(&owner.pubkey(), &p.session.pubkey(), exp, 5 * USDC / 2);
    ok(env.send(&[i], &owner, &[]));
    ok(env.predict_and_settle(&p, &deal, &set, 0, SIDE_RUG));
    ok(env.predict_and_settle(&p, &deal, &set, 1, SIDE_RUG));
    assert_beagly_err(
        env.predict_and_settle(&p, &deal, &set, 2, SIDE_RUG),
        BeaglyError::SessionLimitExceeded,
    );
    assert_eq!(env.player_account(&p).session_spent, 2 * USDC);
    // A fresh session resets the limit; past its expiry it is rejected.
    let i = env.set_session_ix(&owner.pubkey(), &p.session.pubkey(), exp, 50 * USDC);
    ok(env.send(&[i], &owner, &[]));
    env.advance_time(3600);
    assert_beagly_err(
        env.predict_and_settle(&p, &deal, &set, 2, SIDE_RUG),
        BeaglyError::SessionExpired,
    );
    // A random key is never accepted; the owner always is.
    let mallory = env.new_wallet();
    let r = env.relayer.insecure_clone();
    let i = env.predict_ix(&mallory.pubkey(), &p, &deal, 1, 2, SIDE_RUG);
    assert_beagly_err(env.send(&[i], &r, &[&mallory]), BeaglyError::Unauthorized);
    let i = env.predict_ix(&owner.pubkey(), &p, &deal, 1, 2, SIDE_RUG);
    ok(env.send(&[i], &r, &[&owner]));
}

#[test]
fn daily_limit_applies_and_resets_next_day() {
    let (mut env, set, p) = setup_with_stake(2 * USDC);
    let admin = env.authority.insecure_clone();
    let mut params = default_params();
    params.quick_daily_limit = 5 * USDC;
    let i = env.update_config_ix(&admin.pubkey(), params);
    ok(env.send(&[i], &admin, &[]));
    let deal = env.deal(&p, 1);
    ok(env.predict_and_settle(&p, &deal, &set, 0, SIDE_RUG));
    ok(env.predict_and_settle(&p, &deal, &set, 1, SIDE_RUG));
    assert_beagly_err(
        env.predict_and_settle(&p, &deal, &set, 2, SIDE_RUG),
        BeaglyError::DailyLimitExceeded,
    );
    env.advance_time(86_400);
    // Keep the session alive across the day change.
    let owner = p.owner.insecure_clone();
    let exp = env.now() + 3600;
    let i = env.set_session_ix(&owner.pubkey(), &p.session.pubkey(), exp, 100 * USDC);
    ok(env.send(&[i], &owner, &[]));
    let deal = env.deal(&p, 1);
    ok(env.predict_and_settle(&p, &deal, &set, 0, SIDE_RUG));
}

#[test]
fn settle_rejects_wrong_proofs_and_unpredicted_cards() {
    let (mut env, set, p) = setup();
    let deal = env.deal(&p, 1);
    let relayer = env.relayer.insecure_clone();
    let d = env.quick_deal_state(&deal);
    let good = set.reveal(d.cards[0]);
    // A card without a prediction cannot be revealed through Quick (no early outcome leak).
    let i = env.settle_ix(&p, &deal, 1, 0, &good);
    assert_beagly_err(env.send(&[i], &relayer, &[]), BeaglyError::NotPredicted);
    let i = env.predict_ix(&p.session.pubkey(), &p, &deal, 1, 0, SIDE_RUG);
    let m = ok(env.send(&[i], &relayer, &[&p.session]));
    // The prediction event carries no outcome.
    assert_eq!(events::<QuickPredicted>(&m.logs).len(), 1);
    assert!(events::<QuickSettled>(&m.logs).is_empty());

    let mut bad = good.clone();
    bad.outcome ^= 1;
    let i = env.settle_ix(&p, &deal, 1, 0, &bad);
    assert_beagly_err(
        env.send(&[i], &relayer, &[]),
        BeaglyError::CommitmentMismatch,
    );
    let mut bad = good.clone();
    bad.proof[0][5] ^= 0xff;
    let i = env.settle_ix(&p, &deal, 1, 0, &bad);
    assert_beagly_err(
        env.send(&[i], &relayer, &[]),
        BeaglyError::CommitmentMismatch,
    );
    // A valid reveal of a different card does not fit this card's leaf index.
    let other = set.reveal(d.cards[1]);
    let i = env.settle_ix(&p, &deal, 1, 0, &other);
    assert_beagly_err(
        env.send(&[i], &relayer, &[]),
        BeaglyError::CommitmentMismatch,
    );

    let i = env.settle_ix(&p, &deal, 1, 0, &good);
    ok(env.send(&[i], &relayer, &[]));
    let i = env.settle_ix(&p, &deal, 1, 0, &good);
    assert_beagly_err(env.send(&[i], &relayer, &[]), BeaglyError::AlreadySettled);
}

#[test]
fn claim_timeout_pays_as_right_when_no_reveal_arrives() {
    let stake = 2 * USDC;
    let (mut env, set, p) = setup_with_stake(stake);
    let deal = env.deal(&p, 1);
    let relayer = env.relayer.insecure_clone();
    let truth = outcome_of(&env, &set, &deal, 0);
    // Player predicts the wrong side; the relayer withholds the reveal.
    let i = env.predict_ix(&p.session.pubkey(), &p, &deal, 1, 0, truth ^ 1);
    ok(env.send(&[i], &relayer, &[&p.session]));
    let anyone = env.new_wallet();
    let t = env.timeout_ix(&p, &deal, 1, 0);
    assert_beagly_err(
        env.send(&[t.clone()], &anyone, &[]),
        BeaglyError::RevealTimeoutNotReached,
    );
    env.advance_time(299);
    assert_beagly_err(
        env.send(&[t.clone()], &anyone, &[]),
        BeaglyError::RevealTimeoutNotReached,
    );
    env.advance_time(1);
    let m = ok(env.send(&[t.clone()], &anyone, &[]));
    let payout = quick_payout(stake, truth ^ 1, set.p_rug_bps(), 300).unwrap();
    assert_eq!(env.player_account(&p).balance, 100 * USDC - stake + payout);
    let h = env.house();
    assert_eq!((h.timeouts, h.player_wins, h.reserved_liability), (1, 0, 0));
    assert!(events::<QuickSettled>(&m.logs)[0].timeout);
    // The late reveal can no longer flip it, and the timeout cannot be claimed twice.
    let i = env.settle_ix(
        &p,
        &deal,
        1,
        0,
        &set.reveal(env.quick_deal_state(&deal).cards[0]),
    );
    assert_beagly_err(env.send(&[i], &relayer, &[]), BeaglyError::AlreadySettled);
    assert_beagly_err(env.send(&[t], &anyone, &[]), BeaglyError::AlreadySettled);
}

#[test]
fn pause_blocks_new_predictions_but_not_settlement() {
    let (mut env, set, p) = setup();
    let deal = env.deal(&p, 1);
    let relayer = env.relayer.insecure_clone();
    let i = env.predict_ix(&p.session.pubkey(), &p, &deal, 1, 0, SIDE_RUG);
    ok(env.send(&[i], &relayer, &[&p.session]));
    env.set_pause(PAUSE_QUICK);
    let i = env.predict_ix(&p.session.pubkey(), &p, &deal, 1, 1, SIDE_RUG);
    assert_beagly_err(env.send(&[i], &relayer, &[&p.session]), BeaglyError::Paused);
    let i = env.settle_ix(
        &p,
        &deal,
        1,
        0,
        &set.reveal(env.quick_deal_state(&deal).cards[0]),
    );
    ok(env.send(&[i], &relayer, &[]));
}

/// Any admin may pause, and pausing never traps money: with every mode paused by an admin that
/// is not the authority, settles, timeout claims, player withdrawals and house withdrawals all
/// still go through.
#[test]
fn admin_pause_never_blocks_settles_claims_or_withdrawals() {
    let (mut env, set, p) = setup();
    let deal = env.deal(&p, 1);
    let relayer = env.relayer.insecure_clone();
    for c in 0..2u8 {
        let i = env.predict_ix(&p.session.pubkey(), &p, &deal, 1, c, SIDE_RUG);
        ok(env.send(&[i], &relayer, &[&p.session]));
    }
    let admin = env.new_wallet();
    env.add_admin(&admin.pubkey());
    let i = env.admin_ix(
        &admin.pubkey(),
        beagly::instruction::SetPause { paused: PAUSE_ALL },
    );
    ok(env.send(&[i], &admin, &[]));
    assert_eq!(env.config().paused, PAUSE_ALL);

    // Card 0: the relayer settles with the reveal.
    let i = env.settle_ix(
        &p,
        &deal,
        1,
        0,
        &set.reveal(env.quick_deal_state(&deal).cards[0]),
    );
    ok(env.send(&[i], &relayer, &[]));
    // Card 1: nobody reveals; anyone claims the timeout.
    env.advance_time(300);
    let anyone = env.new_wallet();
    let t = env.timeout_ix(&p, &deal, 1, 1);
    ok(env.send(&[t], &anyone, &[]));
    assert_eq!(env.house().reserved_liability, 0);

    // The player withdraws everything with the main wallet.
    let bal = env.player_account(&p).balance;
    let dest = env.token_account(&p.owner.pubkey(), 0);
    let i = env.withdraw_ix(&p.owner.pubkey(), &p.account(), &dest, bal);
    ok(env.send(&[i], &relayer, &[&p.owner]));
    assert_eq!(env.token_balance(&dest), bal);
    assert_eq!(env.player_account(&p).balance, 0);

    // The authority withdraws house funds.
    let auth = env.authority.insecure_clone();
    let auth_token = env.token_account(&auth.pubkey(), 0);
    let i = env.withdraw_house_ix(&auth.pubkey(), &auth_token, USDC);
    ok(env.send(&[i], &auth, &[]));
    assert_eq!(env.token_balance(&auth_token), USDC);

    // New play stays blocked.
    let i = env.quick_deal_ix(&p.session.pubkey(), &relayer.pubkey(), &p.account(), 1);
    assert_beagly_err(env.send(&[i], &relayer, &[&p.session]), BeaglyError::Paused);
}

#[test]
fn close_deal_after_settlement_returns_rent_to_relayer() {
    let (mut env, set, p) = setup();
    let deal = env.deal(&p, 1);
    let relayer = env.relayer.insecure_clone();
    let i = env.predict_ix(&p.session.pubkey(), &p, &deal, 1, 0, SIDE_RUG);
    ok(env.send(&[i], &relayer, &[&p.session]));
    let close = env.close_deal_ix(&p.session.pubkey(), &p, &deal);
    assert_beagly_err(
        env.send(&[close.clone()], &relayer, &[&p.session]),
        BeaglyError::DealNotClosable,
    );
    let i = env.settle_ix(
        &p,
        &deal,
        1,
        0,
        &set.reveal(env.quick_deal_state(&deal).cards[0]),
    );
    ok(env.send(&[i], &relayer, &[]));
    let mallory = Keypair::new();
    env.svm.airdrop(&mallory.pubkey(), 1_000_000_000).unwrap();
    let bad = env.close_deal_ix(&mallory.pubkey(), &p, &deal);
    assert_beagly_err(env.send(&[bad], &mallory, &[]), BeaglyError::Unauthorized);
    let before = env.svm.get_balance(&relayer.pubkey()).unwrap();
    // Unpredicted cards are simply abandoned (they stay used).
    ok(env.send(&[close], &relayer, &[&p.session]));
    assert!(!env.exists(&deal));
    assert!(env.svm.get_balance(&relayer.pubkey()).unwrap() + 10_000 > before);
    assert_eq!(env.player_account(&p).open_deals, 0);
    assert_eq!(env.card_set(1).used_count, 5);
}

/// Depth 14 (16,384 cards): the relayer's predict + settle transaction must stay under the
/// 1,232-byte packet limit and the compute limit.
#[test]
fn quick_predict_and_settle_at_depth_14_fits_one_transaction() {
    let mut env = Env::new();
    env.fund_house(1_000 * USDC);
    let set = TestSet::with_rugs(1, 16_384, 9_830, 14);
    env.publish(&set, CardSetKind::Quick);
    let p = env.player(200 * USDC, 100 * USDC, 100 * USDC);
    let deal = env.deal(&p, 1);
    let d = env.quick_deal_state(&deal);
    let ixs = [
        env.predict_ix(&p.session.pubkey(), &p, &deal, 1, 0, SIDE_RUG),
        env.settle_ix(&p, &deal, 1, 0, &set.reveal(d.cards[0])),
    ];
    let size = tx_size(&ixs, &env.relayer.pubkey(), 2);
    println!("quick predict+settle tx size at depth 14: {size} bytes");
    assert!(size <= 1232, "{size} bytes");
    let m = ok(env.predict_and_settle(&p, &deal, &set, 0, SIDE_RUG));
    println!(
        "CU quick_predict + quick_settle (depth 14): {}",
        m.compute_units_consumed
    );
    assert!(m.compute_units_consumed < 200_000);
}

/// Skip by scrolling: deal 3, predict 1, skip 2. Only the predicted card moves money, the skipped
/// cards are never dealt again, and they can be predicted only until the deal expires.
#[test]
fn skipped_cards_move_no_money_and_are_never_dealt_again() {
    let mut env = Env::new();
    env.fund_house(1_000 * USDC);
    // 4 cards: after a deal of 3 only one card is left in the set.
    let set = TestSet::with_rugs(1, 4, 2, 2);
    env.publish_quick(&set, 2 * USDC);
    let p = env.player(200 * USDC, 100 * USDC, 100 * USDC);
    let deal = env.deal_n(&p, 1, 3);
    let tokens = (
        env.token_balance(&pool_token_pda()),
        env.token_balance(&house_token_pda()),
    );
    let truth = outcome_of(&env, &set, &deal, 1);
    ok(env.predict_and_settle(&p, &deal, &set, 1, truth ^ 1));
    // Only the predicted card's stake moved.
    assert_eq!(env.player_account(&p).balance, 98 * USDC);
    assert_eq!(env.token_balance(&house_token_pda()), tokens.1 + 2 * USDC);
    assert_eq!(env.token_balance(&pool_token_pda()), tokens.0 - 2 * USDC);
    let h = env.house();
    assert_eq!((h.predictions, h.reserved_liability), (1, 0));
    // Skipped cards have no timeout claim.
    let anyone = env.new_wallet();
    env.advance_time(301);
    for i in [0u8, 2] {
        let t = env.timeout_ix(&p, &deal, 1, i);
        assert_beagly_err(env.send(&[t], &anyone, &[]), BeaglyError::NotPredicted);
    }
    // The skipped cards stay used: the last free card is dealt, then the set is exhausted.
    let last = env.deal_n(&p, 1, 1);
    let dealt: Vec<u32> = env.quick_deal_state(&deal).cards[..3].to_vec();
    assert!(!dealt.contains(&env.quick_deal_state(&last).cards[0]));
    let relayer = env.relayer.insecure_clone();
    let i = env.quick_deal_n_ix(&p.session.pubkey(), &relayer.pubkey(), &p.account(), 1, 1);
    assert_beagly_err(
        env.send(&[i], &relayer, &[&p.session]),
        BeaglyError::CardsExhausted,
    );
    // Before the deal expires a scrolled-past card can still be predicted ...
    let truth = outcome_of(&env, &set, &deal, 0);
    ok(env.predict_and_settle(&p, &deal, &set, 0, truth ^ 1));
    assert_eq!(env.player_account(&p).balance, 96 * USDC);
    // ... after it, the card is skipped for good and the balance does not change.
    env.advance_time(7_200);
    let owner = p.owner.insecure_clone();
    let i = env.predict_ix(&owner.pubkey(), &p, &deal, 1, 2, SIDE_RUG);
    assert_beagly_err(
        env.send(&[i], &relayer, &[&owner]),
        BeaglyError::DealExpired,
    );
    assert_eq!(env.player_account(&p).balance, 96 * USDC);
    // The expired deal closes with its unpredicted card abandoned.
    let close = env.close_deal_ix(&owner.pubkey(), &p, &deal);
    ok(env.send(&[close], &relayer, &[&owner]));
    assert_eq!(env.card_set(1).used_count, 4);
}
