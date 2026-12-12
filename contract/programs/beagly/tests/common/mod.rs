//! Shared LiteSVM harness for the Beagly program tests.
#![allow(dead_code)]

use anchor_lang::{
    prelude::{Clock, Pubkey},
    solana_program::instruction::{AccountMeta, Instruction},
    AccountDeserialize, InstructionData, ToAccountMetas,
};
use anchor_spl::token::spl_token;
pub use beagly::state::{
    CardSet, CardSetKind, PlayerAccount, QuickDeal, Room, RoomStatus, RoyaleParams,
};
use beagly::{constants::*, state::*};
use litesvm::{
    types::{FailedTransactionMetadata, TransactionMetadata},
    LiteSVM,
};
use solana_account::Account;
use solana_keypair::Keypair;
use solana_message::{Message, VersionedMessage};
use solana_signer::Signer;
use solana_transaction::versioned::VersionedTransaction;

pub const SYSTEM_ID: Pubkey = anchor_lang::pubkey!("11111111111111111111111111111111");
pub const LOADER_V3: Pubkey = anchor_lang::pubkey!("BPFLoaderUpgradeab1e11111111111111111111111");
pub const DECIMALS: u8 = 6;
pub const USDC: u64 = 1_000_000;
/// Fixed stake of Quick sets published with `Env::publish`.
pub const QUICK_STAKE: u64 = USDC;

pub type TxResult = Result<TransactionMetadata, FailedTransactionMetadata>;

pub fn default_params() -> ConfigParams {
    ConfigParams {
        house_edge_bps: 300,
        max_liability_bps: 100,
        quick_daily_limit: 500 * USDC,
        quick_reveal_timeout_secs: 300,
        quick_deal_ttl_secs: 7_200,
    }
}

pub struct Env {
    pub svm: LiteSVM,
    pub authority: Keypair,
    pub relayer: Keypair,
    pub mint_authority: Keypair,
    pub mint: Pubkey,
}

pub fn pda(seeds: &[&[u8]]) -> Pubkey {
    Pubkey::find_program_address(seeds, &beagly::ID).0
}
pub fn config_pda() -> Pubkey {
    pda(&[CONFIG_SEED])
}
pub fn house_pda() -> Pubkey {
    pda(&[HOUSE_SEED])
}
pub fn pool_token_pda() -> Pubkey {
    pda(&[POOL_TOKEN_SEED])
}
pub fn house_token_pda() -> Pubkey {
    pda(&[HOUSE_TOKEN_SEED])
}
pub fn card_set_pda(set_id: u32) -> Pubkey {
    pda(&[CARD_SET_SEED, &set_id.to_le_bytes()])
}
pub fn player_pda(owner: &Pubkey) -> Pubkey {
    pda(&[PLAYER_SEED, owner.as_ref()])
}
pub fn quick_deal_pda(player_account: &Pubkey, seq: u64) -> Pubkey {
    pda(&[QUICK_DEAL_SEED, player_account.as_ref(), &seq.to_le_bytes()])
}
pub fn royale_settings_pda() -> Pubkey {
    pda(&[ROYALE_SETTINGS_SEED])
}
pub fn room_pda(room_id: u64) -> Pubkey {
    pda(&[ROOM_SEED, &room_id.to_le_bytes()])
}
pub fn program_data_pda() -> Pubkey {
    Pubkey::find_program_address(&[beagly::ID.as_ref()], &LOADER_V3).0
}

pub fn ix<A: ToAccountMetas, D: InstructionData>(accounts: A, data: D) -> Instruction {
    Instruction {
        program_id: beagly::ID,
        accounts: accounts.to_account_metas(None),
        data: data.data(),
    }
}

/// Anchor custom error code for a `BeaglyError` variant.
pub fn code(e: beagly::BeaglyError) -> u32 {
    6000 + e as u32
}

impl Env {
    /// Fresh SVM with the program loaded (upgrade authority = `authority`), a 6-decimal test
    /// USDC mint, and an initialized config.
    pub fn new() -> Self {
        let mut env = Self::bare();
        env.init_config(default_params()).expect("init_config");
        env
    }

    /// Program and mint only; config not initialized.
    pub fn bare() -> Self {
        let mut svm = LiteSVM::new();
        let bytes = include_bytes!("../../../../target/deploy/beagly.so");
        svm.add_program(beagly::ID, bytes).unwrap();
        let authority = Keypair::new();
        let relayer = Keypair::new();
        let mint_authority = Keypair::new();
        // LiteSVM loads the program with no upgrade authority; set ours (ProgramData header:
        // u32 tag, u64 slot, Option<Pubkey>).
        let pd = program_data_pda();
        let mut acc = svm.get_account(&pd).unwrap();
        acc.data[12] = 1;
        acc.data[13..45].copy_from_slice(authority.pubkey().as_ref());
        svm.set_account(pd, acc).unwrap();
        for k in [&authority, &relayer, &mint_authority] {
            svm.airdrop(&k.pubkey(), 100_000_000_000).unwrap();
        }
        let mut env = Env {
            svm,
            authority,
            relayer,
            mint_authority,
            mint: Pubkey::default(),
        };
        env.mint = env.create_mint();
        env.set_time(1_800_000_000);
        env.set_slot(1_000);
        env
    }

    pub fn send(&mut self, ixs: &[Instruction], payer: &Keypair, signers: &[&Keypair]) -> TxResult {
        self.svm.expire_blockhash();
        let bh = self.svm.latest_blockhash();
        let msg = Message::new_with_blockhash(ixs, Some(&payer.pubkey()), &bh);
        let mut all: Vec<&Keypair> = vec![payer];
        for s in signers {
            if s.pubkey() != payer.pubkey() {
                all.push(s);
            }
        }
        let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &all).unwrap();
        self.svm.send_transaction(tx)
    }

    pub fn now(&self) -> i64 {
        self.svm.get_sysvar::<Clock>().unix_timestamp
    }
    pub fn slot(&self) -> u64 {
        self.svm.get_sysvar::<Clock>().slot
    }
    pub fn set_time(&mut self, ts: i64) {
        let mut c: Clock = self.svm.get_sysvar();
        c.unix_timestamp = ts;
        self.svm.set_sysvar(&c);
    }
    pub fn advance_time(&mut self, secs: i64) {
        let t = self.now() + secs;
        self.set_time(t);
    }
    /// Moves the clock slot and writes a synthetic SlotHashes sysvar (LiteSVM does not fill it):
    /// the 150 most recent slots up to `slot - 1`, newest first.
    pub fn set_slot(&mut self, slot: u64) {
        let mut c: Clock = self.svm.get_sysvar();
        c.slot = slot;
        self.svm.set_sysvar(&c);
        let n = 150u64.min(slot);
        let mut data = Vec::with_capacity(8 + n as usize * 40);
        data.extend_from_slice(&n.to_le_bytes());
        for i in 0..n {
            let s = slot - 1 - i;
            data.extend_from_slice(&s.to_le_bytes());
            data.extend_from_slice(&synthetic_slot_hash(s));
        }
        let lamports = self.svm.minimum_balance_for_rent_exemption(data.len());
        self.svm
            .set_account(
                SLOT_HASHES_ID,
                Account {
                    lamports,
                    data,
                    owner: anchor_lang::pubkey!("Sysvar1111111111111111111111111111111111111"),
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
    }
    pub fn advance_slots(&mut self, n: u64) {
        let s = self.slot() + n;
        self.set_slot(s);
    }

    pub fn fetch<T: AccountDeserialize>(&self, key: &Pubkey) -> T {
        let acc = self.svm.get_account(key).expect("account exists");
        T::try_deserialize(&mut acc.data.as_slice()).expect("deserialize")
    }
    /// Raw account data (discriminator included).
    pub fn raw(&self, key: &Pubkey) -> Vec<u8> {
        self.svm.get_account(key).expect("account exists").data
    }
    pub fn exists(&self, key: &Pubkey) -> bool {
        self.svm
            .get_account(key)
            .map(|a| a.lamports > 0)
            .unwrap_or(false)
    }
    pub fn config(&self) -> Config {
        self.fetch(&config_pda())
    }
    pub fn house(&self) -> HouseVault {
        self.fetch(&house_pda())
    }

    // ---- SPL token helpers ----

    fn create_mint(&mut self) -> Pubkey {
        let mint = Keypair::new();
        let space = 82u64;
        let lamports = self.svm.minimum_balance_for_rent_exemption(space as usize);
        let create = create_account_ix(
            &self.mint_authority.pubkey(),
            &mint.pubkey(),
            lamports,
            space,
            &spl_token::ID,
        );
        let init = spl_token::instruction::initialize_mint2(
            &spl_token::ID,
            &mint.pubkey(),
            &self.mint_authority.pubkey(),
            None,
            DECIMALS,
        )
        .unwrap();
        let ma = self.mint_authority.insecure_clone();
        self.send(&[create, init], &ma, &[&mint]).unwrap();
        mint.pubkey()
    }

    /// New token account for `owner`, funded with `amount`.
    pub fn token_account(&mut self, owner: &Pubkey, amount: u64) -> Pubkey {
        let acct = Keypair::new();
        let space = 165u64;
        let lamports = self.svm.minimum_balance_for_rent_exemption(space as usize);
        let ma = self.mint_authority.insecure_clone();
        let create = create_account_ix(
            &ma.pubkey(),
            &acct.pubkey(),
            lamports,
            space,
            &spl_token::ID,
        );
        let init = spl_token::instruction::initialize_account3(
            &spl_token::ID,
            &acct.pubkey(),
            &self.mint,
            owner,
        )
        .unwrap();
        let mut ixs = vec![create, init];
        if amount > 0 {
            ixs.push(
                spl_token::instruction::mint_to(
                    &spl_token::ID,
                    &self.mint,
                    &acct.pubkey(),
                    &ma.pubkey(),
                    &[],
                    amount,
                )
                .unwrap(),
            );
        }
        self.send(&ixs, &ma, &[&acct]).unwrap();
        acct.pubkey()
    }

    pub fn token_balance(&self, acct: &Pubkey) -> u64 {
        let a = self.svm.get_account(acct).unwrap();
        u64::from_le_bytes(a.data[64..72].try_into().unwrap())
    }

    pub fn new_wallet(&mut self) -> Keypair {
        let k = Keypair::new();
        self.svm.airdrop(&k.pubkey(), 10_000_000_000).unwrap();
        k
    }

    // ---- Program instruction builders ----

    pub fn init_config(&mut self, params: ConfigParams) -> TxResult {
        let auth = self.authority.insecure_clone();
        let i = self.init_config_ix(&auth.pubkey(), params);
        self.send(&[i], &auth, &[])
    }

    pub fn init_config_ix(&self, authority: &Pubkey, params: ConfigParams) -> Instruction {
        ix(
            beagly::accounts::InitConfig {
                authority: *authority,
                config: config_pda(),
                house: house_pda(),
                mint: self.mint,
                pool_token: pool_token_pda(),
                house_token: house_token_pda(),
                program: beagly::ID,
                program_data: program_data_pda(),
                token_program: spl_token::ID,
                system_program: SYSTEM_ID,
            },
            beagly::instruction::InitConfig {
                relayer: self.relayer.pubkey(),
                params,
            },
        )
    }

    pub fn authority_ix<D: InstructionData>(&self, signer: &Pubkey, data: D) -> Instruction {
        ix(
            beagly::accounts::AuthorityOnly {
                authority: *signer,
                config: config_pda(),
            },
            data,
        )
    }

    pub fn admin_ix<D: InstructionData>(&self, signer: &Pubkey, data: D) -> Instruction {
        ix(
            beagly::accounts::AdminOnly {
                admin: *signer,
                config: config_pda(),
            },
            data,
        )
    }

    /// `update_config`: the signer must be the Config authority.
    pub fn update_config_ix(&self, signer: &Pubkey, params: ConfigParams) -> Instruction {
        ix(
            beagly::accounts::UpdateConfig {
                admin: *signer,
                config: config_pda(),
            },
            beagly::instruction::UpdateConfig { params },
        )
    }

    pub fn add_admin(&mut self, admin: &Pubkey) {
        let auth = self.authority.insecure_clone();
        let i = self.authority_ix(
            &auth.pubkey(),
            beagly::instruction::AddAdmin { admin: *admin },
        );
        self.send(&[i], &auth, &[]).unwrap();
    }
}

pub fn create_account_ix(
    from: &Pubkey,
    to: &Pubkey,
    lamports: u64,
    space: u64,
    owner: &Pubkey,
) -> Instruction {
    let mut data = Vec::with_capacity(52);
    data.extend_from_slice(&0u32.to_le_bytes());
    data.extend_from_slice(&lamports.to_le_bytes());
    data.extend_from_slice(&space.to_le_bytes());
    data.extend_from_slice(owner.as_ref());
    Instruction {
        program_id: SYSTEM_ID,
        accounts: vec![AccountMeta::new(*from, true), AccountMeta::new(*to, true)],
        data,
    }
}

pub fn synthetic_slot_hash(slot: u64) -> [u8; 32] {
    solana_sha256_hasher::hashv(&[b"synthetic-slot", &slot.to_le_bytes()]).to_bytes()
}

/// Asserts the transaction failed with the given custom error code.
#[track_caller]
/// Layout contract of every versioned account: `version` is the first byte after the 8-byte
/// discriminator, so a client can branch on it before decoding the rest.
pub fn assert_version_byte(data: &[u8], version: u8) {
    assert_eq!(data[8], version, "version byte at offset 8");
}

pub fn assert_err(res: TxResult, expected: u32) {
    match res {
        Ok(_) => panic!("expected error {expected}, transaction succeeded"),
        Err(f) => {
            let s = format!("{:?}", f.err);
            assert!(
                s.contains(&format!("Custom({expected})")),
                "expected Custom({expected}), got {s}\nlogs: {:#?}",
                f.meta.logs
            );
        }
    }
}

#[track_caller]
pub fn assert_beagly_err(res: TxResult, e: beagly::BeaglyError) {
    assert_err(res, code(e))
}

#[track_caller]
pub fn ok(res: TxResult) -> TransactionMetadata {
    match res {
        Ok(m) => m,
        Err(f) => panic!("transaction failed: {:?}\nlogs: {:#?}", f.err, f.meta.logs),
    }
}

// ---- Card sets and Merkle trees (same rules as the backend: pad to 2^depth with zero leaves) ----

pub struct TestSet {
    pub set_id: u32,
    pub depth: u8,
    pub outcomes: Vec<u8>,
    pub metas: Vec<[u8; 32]>,
    pub salts: Vec<[u8; 32]>,
    /// levels[0] = padded leaves, levels[depth] = [root].
    pub levels: Vec<Vec<[u8; 32]>>,
}

impl TestSet {
    pub fn new(set_id: u32, outcomes: Vec<u8>, depth: u8) -> Self {
        use beagly::hashing::*;
        let n = outcomes.len();
        let metas: Vec<[u8; 32]> = (0..n)
            .map(|i| {
                let b = (i as u32).to_le_bytes();
                let mut m = [0u8; 32];
                m[..4].copy_from_slice(&b);
                card_meta_hash(&m, &[2u8; 32], &[3u8; 32], 1)
            })
            .collect();
        let salts: Vec<[u8; 32]> = (0..n)
            .map(|i| {
                solana_sha256_hasher::hashv(&[
                    b"salt",
                    &(i as u32).to_le_bytes(),
                    &set_id.to_le_bytes(),
                ])
                .to_bytes()
            })
            .collect();
        let mut leaves = vec![EMPTY_LEAF; 1usize << depth];
        for i in 0..n {
            leaves[i] = leaf_hash(set_id, i as u32, outcomes[i], &metas[i], &salts[i]);
        }
        let mut levels = vec![leaves];
        for _ in 0..depth {
            let prev = levels.last().unwrap();
            let next: Vec<[u8; 32]> = prev.chunks(2).map(|p| node_hash(&p[0], &p[1])).collect();
            levels.push(next);
        }
        TestSet {
            set_id,
            depth,
            outcomes,
            metas,
            salts,
            levels,
        }
    }

    /// `n` cards with exactly `rugs` RUG outcomes, spread deterministically.
    pub fn with_rugs(set_id: u32, n: usize, rugs: usize, depth: u8) -> Self {
        let mut outcomes = vec![SIDE_RUN; n];
        // Deterministic shuffle of which leaves are RUG.
        let mut idx: Vec<usize> = (0..n).collect();
        idx.sort_by_key(|i| solana_sha256_hasher::hashv(&[&(*i as u64).to_le_bytes()]).to_bytes());
        for i in idx.into_iter().take(rugs) {
            outcomes[i] = SIDE_RUG;
        }
        Self::new(set_id, outcomes, depth)
    }

    pub fn root(&self) -> [u8; 32] {
        self.levels[self.depth as usize][0]
    }
    pub fn len(&self) -> u32 {
        self.outcomes.len() as u32
    }
    pub fn p_rug_bps(&self) -> u16 {
        let rugs = self.outcomes.iter().filter(|o| **o == SIDE_RUG).count() as u64;
        (rugs * BPS / self.outcomes.len() as u64) as u16
    }
    pub fn proof(&self, index: u32) -> Vec<[u8; 32]> {
        (0..self.depth as usize)
            .map(|k| self.levels[k][((index as usize) >> k) ^ 1])
            .collect()
    }
    pub fn reveal(&self, index: u32) -> CardReveal {
        let i = index as usize;
        CardReveal {
            leaf_index: index,
            outcome: self.outcomes[i],
            meta_hash: self.metas[i],
            salt: self.salts[i],
            proof: self.proof(index),
        }
    }
}

/// What a reveal carries (mirrors the instruction args).
#[derive(Clone)]
pub struct CardReveal {
    pub leaf_index: u32,
    pub outcome: u8,
    pub meta_hash: [u8; 32],
    pub salt: [u8; 32],
    pub proof: Vec<[u8; 32]>,
}

impl Env {
    pub fn publish_ix(
        &self,
        admin: &Pubkey,
        set: &TestSet,
        kind: CardSetKind,
        p_rug_bps: u16,
    ) -> Instruction {
        let stake = if kind == CardSetKind::Quick {
            QUICK_STAKE
        } else {
            0
        };
        self.publish_with_stake_ix(admin, set, kind, p_rug_bps, stake)
    }

    pub fn publish_with_stake_ix(
        &self,
        admin: &Pubkey,
        set: &TestSet,
        kind: CardSetKind,
        p_rug_bps: u16,
        stake: u64,
    ) -> Instruction {
        ix(
            beagly::accounts::PublishCardSet {
                admin: *admin,
                config: config_pda(),
                card_set: card_set_pda(set.set_id),
                system_program: SYSTEM_ID,
            },
            beagly::instruction::PublishCardSet {
                args: beagly::PublishCardSetArgs {
                    set_id: set.set_id,
                    kind,
                    merkle_root: set.root(),
                    leaf_count: set.len(),
                    depth: set.depth,
                    p_rug_bps,
                    rule_version: 1,
                    stake,
                },
            },
        )
    }

    pub fn publish(&mut self, set: &TestSet, kind: CardSetKind) {
        let auth = self.authority.insecure_clone();
        let i = self.publish_ix(&auth.pubkey(), set, kind, set.p_rug_bps());
        ok(self.send(&[i], &auth, &[]));
    }

    /// Publishes a Quick set whose fixed stake is `stake`.
    pub fn publish_quick(&mut self, set: &TestSet, stake: u64) {
        let auth = self.authority.insecure_clone();
        let i = self.publish_with_stake_ix(
            &auth.pubkey(),
            set,
            CardSetKind::Quick,
            set.p_rug_bps(),
            stake,
        );
        ok(self.send(&[i], &auth, &[]));
    }

    pub fn set_stake_ix(&self, admin: &Pubkey, set_id: u32, stake: u64) -> Instruction {
        ix(
            beagly::accounts::SetCardSetStake {
                admin: *admin,
                config: config_pda(),
                card_set: card_set_pda(set_id),
            },
            beagly::instruction::SetCardSetStake { stake },
        )
    }

    pub fn set_stake(&mut self, set_id: u32, stake: u64) {
        let auth = self.authority.insecure_clone();
        let i = self.set_stake_ix(&auth.pubkey(), set_id, stake);
        ok(self.send(&[i], &auth, &[]));
    }

    pub fn card_set(&self, set_id: u32) -> CardSet {
        self.fetch(&card_set_pda(set_id))
    }
}

impl Env {
    pub fn reveal_card_ix(&self, set_id: u32, r: &CardReveal) -> Instruction {
        ix(
            beagly::accounts::RevealCard {
                config: config_pda(),
                card_set: card_set_pda(set_id),
            },
            beagly::instruction::RevealCard {
                leaf_index: r.leaf_index,
                outcome: r.outcome,
                meta_hash: r.meta_hash,
                salt: r.salt,
                proof: r.proof.clone(),
            },
        )
    }

    pub fn set_pause(&mut self, paused: u8) {
        let auth = self.authority.insecure_clone();
        let i = self.admin_ix(&auth.pubkey(), beagly::instruction::SetPause { paused });
        ok(self.send(&[i], &auth, &[]));
    }
}

/// Decodes Anchor `emit!` events of type `E` from transaction logs.
pub fn events<E: anchor_lang::AnchorDeserialize + anchor_lang::Discriminator>(
    logs: &[String],
) -> Vec<E> {
    use base64::Engine;
    logs.iter()
        .filter_map(|l| l.strip_prefix("Program data: "))
        .filter_map(|b| base64::engine::general_purpose::STANDARD.decode(b).ok())
        .filter(|d| d.starts_with(E::DISCRIMINATOR))
        .filter_map(|d| E::deserialize(&mut &d[E::DISCRIMINATOR.len()..]).ok())
        .collect()
}

// ---- Players ----

pub struct Player {
    pub owner: Keypair,
    pub session: Keypair,
    pub token: Pubkey,
}

impl Player {
    pub fn account(&self) -> Pubkey {
        player_pda(&self.owner.pubkey())
    }
}

impl Env {
    pub fn deposit_ix(
        &self,
        owner: &Pubkey,
        payer: &Pubkey,
        owner_token: &Pubkey,
        amount: u64,
    ) -> Instruction {
        ix(
            beagly::accounts::Deposit {
                owner: *owner,
                payer: *payer,
                config: config_pda(),
                player_account: player_pda(owner),
                mint: self.mint,
                owner_token: *owner_token,
                pool_token: pool_token_pda(),
                token_program: spl_token::ID,
                system_program: SYSTEM_ID,
            },
            beagly::instruction::Deposit { amount },
        )
    }

    pub fn owner_ix<D: InstructionData>(&self, owner: &Pubkey, data: D) -> Instruction {
        ix(
            beagly::accounts::OwnerOnly {
                owner: *owner,
                player_account: player_pda(owner),
            },
            data,
        )
    }

    pub fn set_session_ix(
        &self,
        owner: &Pubkey,
        session: &Pubkey,
        expiry: i64,
        limit: u64,
    ) -> Instruction {
        self.owner_ix(
            owner,
            beagly::instruction::SetSession {
                session_key: *session,
                expiry,
                limit,
            },
        )
    }

    pub fn withdraw_ix(
        &self,
        owner: &Pubkey,
        player_account: &Pubkey,
        destination: &Pubkey,
        amount: u64,
    ) -> Instruction {
        ix(
            beagly::accounts::Withdraw {
                owner: *owner,
                config: config_pda(),
                player_account: *player_account,
                mint: self.mint,
                destination: *destination,
                pool_token: pool_token_pda(),
                token_program: spl_token::ID,
            },
            beagly::instruction::Withdraw { amount },
        )
    }

    /// New player with `wallet_usdc` in their wallet, `deposit` of it deposited and a session
    /// key (24 h, limit `session_limit`) registered, all in one transaction paid by the relayer.
    pub fn player(&mut self, wallet_usdc: u64, deposit: u64, session_limit: u64) -> Player {
        let owner = self.new_wallet();
        let session = Keypair::new();
        let token = self.token_account(&owner.pubkey(), wallet_usdc);
        let relayer = self.relayer.insecure_clone();
        let exp = self.now() + 24 * 3600;
        let ixs = [
            self.deposit_ix(&owner.pubkey(), &relayer.pubkey(), &token, deposit),
            self.set_session_ix(&owner.pubkey(), &session.pubkey(), exp, session_limit),
        ];
        ok(self.send(&ixs, &relayer, &[&owner]));
        Player {
            owner,
            session,
            token,
        }
    }

    pub fn player_account(&self, p: &Player) -> PlayerAccount {
        self.fetch(&p.account())
    }
}

// ---- Quick ----

impl Env {
    pub fn fund_house_ix(&self, admin: &Pubkey, admin_token: &Pubkey, amount: u64) -> Instruction {
        ix(
            beagly::accounts::FundHouse {
                admin: *admin,
                config: config_pda(),
                house: house_pda(),
                mint: self.mint,
                admin_token: *admin_token,
                house_token: house_token_pda(),
                token_program: spl_token::ID,
            },
            beagly::instruction::FundHouse { amount },
        )
    }

    /// Authority mints itself `amount` and funds the house with it.
    pub fn fund_house(&mut self, amount: u64) {
        let auth = self.authority.insecure_clone();
        let t = self.token_account(&auth.pubkey(), amount);
        let i = self.fund_house_ix(&auth.pubkey(), &t, amount);
        ok(self.send(&[i], &auth, &[]));
    }

    pub fn withdraw_house_ix(
        &self,
        authority: &Pubkey,
        destination: &Pubkey,
        amount: u64,
    ) -> Instruction {
        ix(
            beagly::accounts::WithdrawHouse {
                authority: *authority,
                config: config_pda(),
                house: house_pda(),
                mint: self.mint,
                destination: *destination,
                house_token: house_token_pda(),
                token_program: spl_token::ID,
            },
            beagly::instruction::WithdrawHouse { amount },
        )
    }

    /// Requests a full deal of `MAX_DEAL_SIZE` cards.
    pub fn quick_deal_ix(
        &self,
        signer: &Pubkey,
        payer: &Pubkey,
        player_account: &Pubkey,
        set_id: u32,
    ) -> Instruction {
        self.quick_deal_n_ix(signer, payer, player_account, set_id, MAX_DEAL_SIZE as u8)
    }

    pub fn quick_deal_n_ix(
        &self,
        signer: &Pubkey,
        payer: &Pubkey,
        player_account: &Pubkey,
        set_id: u32,
        count: u8,
    ) -> Instruction {
        let seq = self
            .svm
            .get_account(player_account)
            .map(|a| {
                PlayerAccount::try_deserialize(&mut a.data.as_slice())
                    .unwrap()
                    .deal_seq
            })
            .unwrap_or(0);
        ix(
            beagly::accounts::QuickDealRequest {
                signer: *signer,
                payer: *payer,
                config: config_pda(),
                player_account: *player_account,
                card_set: card_set_pda(set_id),
                quick_deal: quick_deal_pda(player_account, seq),
                system_program: SYSTEM_ID,
            },
            beagly::instruction::QuickRequestDeal { count },
        )
    }

    pub fn quick_draw_ix(&self, deal: &Pubkey, set_id: u32) -> Instruction {
        ix(
            beagly::accounts::QuickDraw {
                quick_deal: *deal,
                card_set: card_set_pda(set_id),
                slot_hashes: SLOT_HASHES_ID,
            },
            beagly::instruction::QuickDraw {},
        )
    }

    /// Session key requests a full deal (relayer pays), two slots pass, relayer draws it.
    pub fn deal(&mut self, p: &Player, set_id: u32) -> Pubkey {
        self.deal_n(p, set_id, MAX_DEAL_SIZE as u8)
    }

    pub fn deal_n(&mut self, p: &Player, set_id: u32, count: u8) -> Pubkey {
        let seq = self.player_account(p).deal_seq;
        let relayer = self.relayer.insecure_clone();
        let session = p.session.insecure_clone();
        let i = self.quick_deal_n_ix(
            &session.pubkey(),
            &relayer.pubkey(),
            &p.account(),
            set_id,
            count,
        );
        ok(self.send(&[i], &relayer, &[&session]));
        let deal = quick_deal_pda(&p.account(), seq);
        self.advance_slots(2);
        let i = self.quick_draw_ix(&deal, set_id);
        ok(self.send(&[i], &relayer, &[]));
        deal
    }

    pub fn quick_deal_state(&self, deal: &Pubkey) -> QuickDeal {
        self.fetch(deal)
    }

    pub fn predict_ix(
        &self,
        signer: &Pubkey,
        p: &Player,
        deal: &Pubkey,
        set_id: u32,
        card_index: u8,
        side: u8,
    ) -> Instruction {
        ix(
            beagly::accounts::QuickPredict {
                signer: *signer,
                config: config_pda(),
                house: house_pda(),
                house_token: house_token_pda(),
                player_account: p.account(),
                quick_deal: *deal,
                card_set: card_set_pda(set_id),
            },
            beagly::instruction::QuickPredict { card_index, side },
        )
    }

    fn resolve_accounts(
        &self,
        p: &Player,
        deal: &Pubkey,
        set_id: u32,
    ) -> beagly::accounts::QuickResolve {
        beagly::accounts::QuickResolve {
            config: config_pda(),
            house: house_pda(),
            player_account: p.account(),
            quick_deal: *deal,
            card_set: card_set_pda(set_id),
            mint: self.mint,
            pool_token: pool_token_pda(),
            house_token: house_token_pda(),
            token_program: spl_token::ID,
        }
    }

    pub fn settle_ix(
        &self,
        p: &Player,
        deal: &Pubkey,
        set_id: u32,
        card_index: u8,
        r: &CardReveal,
    ) -> Instruction {
        ix(
            self.resolve_accounts(p, deal, set_id),
            beagly::instruction::QuickSettle {
                card_index,
                outcome: r.outcome,
                meta_hash: r.meta_hash,
                salt: r.salt,
                proof: r.proof.clone(),
            },
        )
    }

    pub fn timeout_ix(
        &self,
        p: &Player,
        deal: &Pubkey,
        set_id: u32,
        card_index: u8,
    ) -> Instruction {
        ix(
            self.resolve_accounts(p, deal, set_id),
            beagly::instruction::QuickClaimTimeout { card_index },
        )
    }

    pub fn close_deal_ix(&self, signer: &Pubkey, p: &Player, deal: &Pubkey) -> Instruction {
        ix(
            beagly::accounts::CloseQuickDeal {
                signer: *signer,
                player_account: p.account(),
                quick_deal: *deal,
                rent_payer: self.relayer.pubkey(),
            },
            beagly::instruction::CloseQuickDeal {},
        )
    }

    /// Session key predicts and the relayer appends the reveal: one transaction, relayer pays.
    pub fn predict_and_settle(
        &mut self,
        p: &Player,
        deal: &Pubkey,
        set: &TestSet,
        card_index: u8,
        side: u8,
    ) -> TxResult {
        let d = self.quick_deal_state(deal);
        let r = set.reveal(d.cards[card_index as usize]);
        let ixs = [
            self.predict_ix(&p.session.pubkey(), p, deal, set.set_id, card_index, side),
            self.settle_ix(p, deal, set.set_id, card_index, &r),
        ];
        let relayer = self.relayer.insecure_clone();
        let session = p.session.insecure_clone();
        self.send(&ixs, &relayer, &[&session])
    }
}

/// Wire size of a legacy transaction with `signers` signatures.
pub fn tx_size(ixs: &[Instruction], payer: &Pubkey, signers: usize) -> usize {
    let msg = Message::new(ixs, Some(payer));
    1 + 64 * signers + msg.serialize().len()
}

// ---- Battle Royale ----

pub fn default_royale_params() -> RoyaleParams {
    RoyaleParams {
        pick_time_secs: 15,
        reveal_time_secs: 15,
        rounds_max: 3,
        allowed_entries: [5 * USDC, 10 * USDC, 0, 0],
        max_players: 4,
        fee_bps: 200,
        min_lead_secs: 0,
        max_lead_secs: 3600,
        stuck_timeout_secs: 300,
    }
}

/// How a player behaves in one round.
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Pick {
    Right,
    Wrong,
    /// Never commits.
    Skip,
    /// Commits the right side but never reveals.
    Hide,
}

pub fn pick_salt(room_id: u64, round: u8, index: usize) -> [u8; 32] {
    solana_sha256_hasher::hashv(&[b"pick-salt", &room_id.to_le_bytes(), &[round, index as u8]])
        .to_bytes()
}

impl Env {
    pub fn set_royale_settings_ix(&self, admin: &Pubkey, params: RoyaleParams) -> Instruction {
        ix(
            beagly::accounts::SetRoyaleSettings {
                admin: *admin,
                config: config_pda(),
                royale_settings: royale_settings_pda(),
                system_program: SYSTEM_ID,
            },
            beagly::instruction::SetRoyaleSettings { params },
        )
    }

    pub fn set_royale_settings(&mut self, params: RoyaleParams) {
        let auth = self.authority.insecure_clone();
        let i = self.set_royale_settings_ix(&auth.pubkey(), params);
        ok(self.send(&[i], &auth, &[]));
    }

    pub fn schedule_room_ix(
        &self,
        admin: &Pubkey,
        room_id: u64,
        set_id: u32,
        entry: u64,
        start_ts: i64,
        private: bool,
    ) -> Instruction {
        ix(
            beagly::accounts::ScheduleRoom {
                admin: *admin,
                config: config_pda(),
                royale_settings: royale_settings_pda(),
                card_set: card_set_pda(set_id),
                room: room_pda(room_id),
                system_program: SYSTEM_ID,
            },
            beagly::instruction::ScheduleRoom {
                room_id,
                entry,
                start_ts,
                private,
            },
        )
    }

    pub fn schedule_room(
        &mut self,
        room_id: u64,
        set_id: u32,
        entry: u64,
        start_ts: i64,
        private: bool,
    ) {
        let auth = self.authority.insecure_clone();
        let i = self.schedule_room_ix(&auth.pubkey(), room_id, set_id, entry, start_ts, private);
        ok(self.send(&[i], &auth, &[]));
    }

    pub fn create_private_room_ix(
        &self,
        signer: &Pubkey,
        p: &Player,
        room_id: u64,
        set_id: u32,
        entry: u64,
        start_ts: i64,
    ) -> Instruction {
        ix(
            beagly::accounts::CreatePrivateRoom {
                signer: *signer,
                payer: self.relayer.pubkey(),
                config: config_pda(),
                royale_settings: royale_settings_pda(),
                player_account: p.account(),
                card_set: card_set_pda(set_id),
                room: room_pda(room_id),
                system_program: SYSTEM_ID,
            },
            beagly::instruction::CreatePrivateRoom {
                room_id,
                entry,
                start_ts,
            },
        )
    }

    pub fn join_ix(
        &self,
        signer: &Pubkey,
        p: &Player,
        room_id: u64,
        cosigner: Option<Pubkey>,
    ) -> Instruction {
        ix(
            beagly::accounts::JoinRoom {
                signer: *signer,
                config: config_pda(),
                player_account: p.account(),
                room: room_pda(room_id),
                cosigner,
            },
            beagly::instruction::JoinRoom {},
        )
    }

    /// Session key joins, relayer pays (and co-signs, which private rooms need).
    pub fn join(&mut self, p: &Player, room_id: u64) -> TxResult {
        let relayer = self.relayer.insecure_clone();
        let i = self.join_ix(&p.session.pubkey(), p, room_id, Some(relayer.pubkey()));
        self.send(&[i], &relayer, &[&p.session])
    }

    pub fn start_room_ix(&self, room_id: u64, set_id: u32) -> Instruction {
        ix(
            beagly::accounts::StartRoom {
                room: room_pda(room_id),
                card_set: card_set_pda(set_id),
            },
            beagly::instruction::StartRoom {},
        )
    }

    pub fn royale_draw_ix(&self, room_id: u64, set_id: u32) -> Instruction {
        ix(
            beagly::accounts::RoyaleDraw {
                room: room_pda(room_id),
                card_set: card_set_pda(set_id),
                slot_hashes: SLOT_HASHES_ID,
            },
            beagly::instruction::RoyaleDraw {},
        )
    }

    pub fn commit_ix(
        &self,
        signer: &Pubkey,
        p: &Player,
        room_id: u64,
        commitment: [u8; 32],
    ) -> Instruction {
        ix(
            beagly::accounts::RoyaleCommit {
                signer: *signer,
                player_account: p.account(),
                room: room_pda(room_id),
            },
            beagly::instruction::RoyaleCommit { commitment },
        )
    }

    pub fn reveal_pick_ix(&self, room_id: u64, index: u8, side: u8, salt: [u8; 32]) -> Instruction {
        ix(
            beagly::accounts::RoyaleRevealPick {
                room: room_pda(room_id),
            },
            beagly::instruction::RoyaleRevealPick { index, side, salt },
        )
    }

    pub fn settle_round_ix(&self, room_id: u64, set_id: u32, r: &CardReveal) -> Instruction {
        ix(
            beagly::accounts::RoyaleSettleRound {
                config: config_pda(),
                house: house_pda(),
                room: room_pda(room_id),
                card_set: card_set_pda(set_id),
                mint: self.mint,
                pool_token: pool_token_pda(),
                house_token: house_token_pda(),
                token_program: spl_token::ID,
            },
            beagly::instruction::RoyaleSettleRound {
                outcome: r.outcome,
                meta_hash: r.meta_hash,
                salt: r.salt,
                proof: r.proof.clone(),
            },
        )
    }

    pub fn cancel_room_ix(&self, room_id: u64) -> Instruction {
        ix(
            beagly::accounts::CancelRoom {
                room: room_pda(room_id),
            },
            beagly::instruction::CancelRoom {},
        )
    }

    pub fn claim_ix(&self, room_id: u64, player_account: &Pubkey) -> Instruction {
        ix(
            beagly::accounts::RoyaleClaim {
                room: room_pda(room_id),
                player_account: *player_account,
            },
            beagly::instruction::RoyaleClaim {},
        )
    }

    pub fn close_room_ix(&self, room_id: u64, rent_payer: &Pubkey) -> Instruction {
        ix(
            beagly::accounts::CloseRoom {
                room: room_pda(room_id),
                rent_payer: *rent_payer,
            },
            beagly::instruction::CloseRoom {},
        )
    }

    pub fn room(&self, room_id: u64) -> Room {
        self.fetch(&room_pda(room_id))
    }

    /// Relayer sends a permissionless instruction.
    pub fn crank(&mut self, i: Instruction) -> TxResult {
        let relayer = self.relayer.insecure_clone();
        self.send(&[i], &relayer, &[])
    }

    /// Starts room `room_id` (jumping to its start time) and runs until the first card is drawn.
    pub fn start_and_draw(&mut self, room_id: u64, set_id: u32) {
        let start = self.room(room_id).start_ts;
        if self.now() < start {
            self.set_time(start);
        }
        ok(self.crank(self.start_room_ix(room_id, set_id)));
        self.advance_slots(2);
        ok(self.crank(self.royale_draw_ix(room_id, set_id)));
    }

    /// Plays the current round: commits, reveals and settles following `picks` (one per player,
    /// eliminated players ignored). Draws the next card afterwards if the room continues.
    pub fn play_round(
        &mut self,
        room_id: u64,
        set: &TestSet,
        players: &[&Player],
        picks: &[Pick],
    ) -> TransactionMetadata {
        let room = self.room(room_id);
        assert_eq!(room.status, RoomStatus::Picking);
        let truth = set.outcomes[room.card as usize];
        let relayer = self.relayer.insecure_clone();
        let mut sides = vec![None; players.len()];
        for (i, p) in players.iter().enumerate() {
            if room.alive & (1 << i) == 0 || picks[i] == Pick::Skip {
                continue;
            }
            let side = if picks[i] == Pick::Wrong {
                truth ^ 1
            } else {
                truth
            };
            let salt = pick_salt(room_id, room.round, i);
            let c = beagly::hashing::picks_hash(
                room.draw_id,
                &room.players[i].to_bytes(),
                side as u16,
                &salt,
            );
            let ix = self.commit_ix(&p.session.pubkey(), p, room_id, c);
            ok(self.send(&[ix], &relayer, &[&p.session]));
            sides[i] = Some((side, salt));
        }
        let room = self.room(room_id);
        if room.committed & room.alive != room.alive {
            self.set_time(room.pick_deadline);
        }
        let mut hidden = false;
        for i in 0..players.len() {
            if let Some((side, salt)) = sides[i] {
                if picks[i] == Pick::Hide {
                    hidden = true;
                    continue;
                }
                ok(self.crank(self.reveal_pick_ix(room_id, i as u8, side, salt)));
            }
        }
        if hidden {
            self.set_time(room.reveal_deadline);
        }
        let m = ok(self.crank(self.settle_round_ix(room_id, set.set_id, &set.reveal(room.card))));
        if self.room(room_id).status == RoomStatus::AwaitingDraw {
            self.advance_slots(2);
            ok(self.crank(self.royale_draw_ix(room_id, set.set_id)));
        }
        m
    }

    pub fn claim_all(&mut self, room_id: u64, players: &[&Player]) -> Vec<u64> {
        players
            .iter()
            .map(|p| {
                let before = self.player_account(p).balance;
                ok(self.crank(self.claim_ix(room_id, &p.account())));
                self.player_account(p).balance - before
            })
            .collect()
    }
}
