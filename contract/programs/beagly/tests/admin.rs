mod common;

use anchor_lang::Space;
use beagly::{
    constants::*,
    instruction as bix,
    state::{Config, HouseVault},
    BeaglyError,
};
use common::*;
use solana_keypair::Keypair;
use solana_signer::Signer;

#[test]
fn init_config_sets_authority_mint_and_token_accounts() {
    let env = Env::new();
    let c = env.config();
    assert_eq!(c.authority, env.authority.pubkey());
    assert_eq!(c.relayer, env.relayer.pubkey());
    assert_eq!(c.mint, env.mint);
    assert_eq!(c.pool_token, pool_token_pda());
    assert_eq!(c.house_token, house_token_pda());
    assert_eq!(c.params, default_params());
    assert_eq!(c.paused, 0);
    assert_eq!(c.admin_count, 0);
    assert_eq!(env.token_balance(&pool_token_pda()), 0);
    assert_eq!(env.house().reserved_liability, 0);
}

#[test]
fn init_config_sets_layout_version_and_zero_reserved() {
    let env = Env::new();
    let c = env.config();
    assert_eq!(c.version, Config::VERSION);
    assert_eq!(c.version, 1);
    assert_eq!(c._reserved, [0u8; Config::RESERVED]);
    let data = env.raw(&config_pda());
    assert_eq!(data.len(), 8 + Config::INIT_SPACE);
    assert_version_byte(&data, 1);

    let h = env.house();
    assert_eq!(h.version, HouseVault::VERSION);
    assert_eq!(h.version, 1);
    assert_eq!(h._reserved, [0u8; HouseVault::RESERVED]);
    let data = env.raw(&house_pda());
    assert_eq!(data.len(), 8 + HouseVault::INIT_SPACE);
    assert_version_byte(&data, 1);
}

#[test]
fn init_config_rejects_non_upgrade_authority() {
    let mut env = Env::bare();
    let mallory = env.new_wallet();
    let i = env.init_config_ix(&mallory.pubkey(), default_params());
    assert_beagly_err(env.send(&[i], &mallory, &[]), BeaglyError::Unauthorized);
}

/// The upgrade authority gates `init_config` only. Afterwards the config authority and the
/// upgrade authority are separate roles: moving the upgrade authority (e.g. to a multisig)
/// changes nothing in `Config`, and the new upgrade authority gets no admin rights from it.
#[test]
fn config_authority_is_independent_of_the_upgrade_authority() {
    let mut env = Env::new();
    let multisig = env.new_wallet();
    let pd = program_data_pda();
    let mut acc = env.svm.get_account(&pd).unwrap();
    acc.data[13..45].copy_from_slice(multisig.pubkey().as_ref());
    env.svm.set_account(pd, acc).unwrap();

    assert_eq!(env.config().authority, env.authority.pubkey());
    let admin = env.new_wallet();
    let i = env.authority_ix(
        &multisig.pubkey(),
        bix::AddAdmin {
            admin: admin.pubkey(),
        },
    );
    assert_beagly_err(env.send(&[i], &multisig, &[]), BeaglyError::Unauthorized);
    env.add_admin(&admin.pubkey());
    assert_eq!(env.config().admin_count, 1);
    // init_config cannot run again, whoever holds the upgrade authority.
    let i = env.init_config_ix(&multisig.pubkey(), default_params());
    assert!(env.send(&[i], &multisig, &[]).is_err());
}

#[test]
fn init_config_rejects_bad_params() {
    let mut env = Env::bare();
    let mut p = default_params();
    p.house_edge_bps = MAX_HOUSE_EDGE_BPS + 1;
    assert_beagly_err(env.init_config(p), BeaglyError::InvalidParams);
    let mut p = default_params();
    p.max_liability_bps = 0;
    assert_beagly_err(env.init_config(p), BeaglyError::InvalidParams);
    let mut p = default_params();
    p.quick_reveal_timeout_secs = 1;
    assert_beagly_err(env.init_config(p), BeaglyError::InvalidParams);
    for ttl in [MIN_DEAL_TTL_SECS - 1, MAX_DEAL_TTL_SECS + 1] {
        let mut p = default_params();
        p.quick_deal_ttl_secs = ttl;
        assert_beagly_err(env.init_config(p), BeaglyError::InvalidParams);
    }
    ok(env.init_config(default_params()));
    // A second init fails (account already exists).
    assert!(env.init_config(default_params()).is_err());
}

#[test]
fn authority_adds_and_removes_admins() {
    let mut env = Env::new();
    let a = Keypair::new().pubkey();
    let b = Keypair::new().pubkey();
    env.add_admin(&a);
    env.add_admin(&b);
    let c = env.config();
    assert_eq!(c.admin_count, 2);
    assert!(c.is_admin(&a) && c.is_admin(&b));

    let auth = env.authority.insecure_clone();
    let dup = env.authority_ix(&auth.pubkey(), bix::AddAdmin { admin: a });
    assert_beagly_err(env.send(&[dup], &auth, &[]), BeaglyError::AlreadyAdmin);

    let rm = env.authority_ix(&auth.pubkey(), bix::RemoveAdmin { admin: a });
    ok(env.send(&[rm], &auth, &[]));
    let c = env.config();
    assert_eq!(c.admin_count, 1);
    assert!(!c.is_admin(&a) && c.is_admin(&b));

    let rm = env.authority_ix(&auth.pubkey(), bix::RemoveAdmin { admin: a });
    assert_beagly_err(env.send(&[rm], &auth, &[]), BeaglyError::NotAdmin);
}

#[test]
fn admin_list_is_bounded() {
    let mut env = Env::new();
    for _ in 0..8 {
        env.add_admin(&Keypair::new().pubkey());
    }
    let auth = env.authority.insecure_clone();
    let i = env.authority_ix(
        &auth.pubkey(),
        bix::AddAdmin {
            admin: Keypair::new().pubkey(),
        },
    );
    assert_beagly_err(env.send(&[i], &auth, &[]), BeaglyError::AdminListFull);
}

#[test]
fn non_authority_rejected_on_every_authority_instruction() {
    let mut env = Env::new();
    let admin = env.new_wallet();
    env.add_admin(&admin.pubkey());
    let k = Keypair::new().pubkey();
    // Even an admin cannot edit the admin list, the relayer or the authority.
    for signer in [admin.insecure_clone(), env.new_wallet()] {
        let s = signer.pubkey();
        let ixs = [
            env.authority_ix(&s, bix::AddAdmin { admin: k }),
            env.authority_ix(
                &s,
                bix::RemoveAdmin {
                    admin: admin.pubkey(),
                },
            ),
            env.authority_ix(&s, bix::SetRelayer { relayer: k }),
            env.authority_ix(&s, bix::TransferAuthority { new_authority: k }),
        ];
        for i in ixs {
            assert_beagly_err(env.send(&[i], &signer, &[]), BeaglyError::Unauthorized);
        }
    }
}

#[test]
fn non_admin_rejected_on_admin_config_instructions() {
    let mut env = Env::new();
    let mallory = env.new_wallet();
    let s = mallory.pubkey();
    for i in [
        env.update_config_ix(&s, default_params()),
        env.admin_ix(
            &s,
            bix::SetPause {
                paused: PAUSE_QUICK,
            },
        ),
    ] {
        assert_beagly_err(env.send(&[i], &mallory, &[]), BeaglyError::Unauthorized);
    }
}

#[test]
fn authority_updates_params() {
    let mut env = Env::new();
    let auth = env.authority.insecure_clone();
    let mut p = default_params();
    p.house_edge_bps = 200;
    let i = env.update_config_ix(&auth.pubkey(), p);
    ok(env.send(&[i], &auth, &[]));
    assert_eq!(env.config().params.house_edge_bps, 200);
}

/// Quick parameters bound what the house can lose (max liability, reveal timeout, daily limit,
/// edge), so an admin that is not the Config authority cannot change them.
#[test]
fn admin_that_is_not_the_authority_cannot_update_config() {
    let mut env = Env::new();
    let admin = env.new_wallet();
    env.add_admin(&admin.pubkey());
    let before = env.config().params;
    let mut p = default_params();
    p.max_liability_bps = MAX_LIABILITY_BPS;
    p.quick_reveal_timeout_secs = MIN_REVEAL_TIMEOUT_SECS;
    let i = env.update_config_ix(&admin.pubkey(), p);
    assert_beagly_err(env.send(&[i], &admin, &[]), BeaglyError::Unauthorized);
    assert_eq!(env.config().params, before);
}

#[test]
fn admin_sets_pause() {
    let mut env = Env::new();
    let admin = env.new_wallet();
    env.add_admin(&admin.pubkey());
    let i = env.admin_ix(
        &admin.pubkey(),
        bix::SetPause {
            paused: PAUSE_QUICK | PAUSE_ROYALE,
        },
    );
    ok(env.send(&[i], &admin, &[]));
    assert_eq!(env.config().paused, PAUSE_QUICK | PAUSE_ROYALE);

    let i = env.admin_ix(&admin.pubkey(), bix::SetPause { paused: 0x80 });
    assert_beagly_err(env.send(&[i], &admin, &[]), BeaglyError::InvalidParams);

    // The authority is an admin too.
    let auth = env.authority.insecure_clone();
    let i = env.admin_ix(&auth.pubkey(), bix::SetPause { paused: 0 });
    ok(env.send(&[i], &auth, &[]));
    assert_eq!(env.config().paused, 0);
}

#[test]
fn authority_rotates_relayer_and_authority() {
    let mut env = Env::new();
    let auth = env.authority.insecure_clone();
    let r = Keypair::new().pubkey();
    let i = env.authority_ix(&auth.pubkey(), bix::SetRelayer { relayer: r });
    ok(env.send(&[i], &auth, &[]));
    assert_eq!(env.config().relayer, r);

    let next = env.new_wallet();
    let i = env.authority_ix(
        &auth.pubkey(),
        bix::TransferAuthority {
            new_authority: next.pubkey(),
        },
    );
    ok(env.send(&[i], &auth, &[]));
    assert_eq!(env.config().authority, next.pubkey());
    // The old authority lost its rights.
    let i = env.authority_ix(&auth.pubkey(), bix::SetRelayer { relayer: r });
    assert_beagly_err(env.send(&[i], &auth, &[]), BeaglyError::Unauthorized);
}
