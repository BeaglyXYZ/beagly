//! Hash scheme v1. Every function here produces the same bytes as
//! `packages/shared/src/hash.ts`; the golden vectors below are shared with `hash.test.ts`.
//! Change both sides in the same PR or neither. Spec: docs/research/solana-design.md §3.2.
//!
//! Outcome encoding (matches `Outcome` in hash.ts): 0 = RUN, 1 = RUG.
use solana_sha256_hasher::hashv;

pub const LEAF_DOMAIN: &[u8] = b"beagly:leaf:v1";
pub const META_DOMAIN: &[u8] = b"beagly:meta:v1";
pub const PICKS_DOMAIN: &[u8] = b"beagly:picks:v1";
pub const DRAW_DOMAIN: &[u8] = b"beagly:draw:v1";
/// Padding leaf for tree slots at index >= leaf_count.
pub const EMPTY_LEAF: [u8; 32] = [0u8; 32];

/// meta = sha256("beagly:meta:v1" || token_mint(32) || pool(32) || snapshot_sha256(32) || rule_version u16 LE)
pub fn card_meta_hash(
    token_mint: &[u8; 32],
    pool: &[u8; 32],
    snapshot_sha256: &[u8; 32],
    rule_version: u16,
) -> [u8; 32] {
    hashv(&[
        META_DOMAIN,
        token_mint,
        pool,
        snapshot_sha256,
        &rule_version.to_le_bytes(),
    ])
    .to_bytes()
}

/// leaf = sha256(0x00 || "beagly:leaf:v1" || set_id u32 LE || leaf_index u32 LE || outcome u8 || meta(32) || salt(32))
pub fn leaf_hash(
    set_id: u32,
    leaf_index: u32,
    outcome: u8,
    meta: &[u8; 32],
    salt: &[u8; 32],
) -> [u8; 32] {
    hashv(&[
        &[0u8],
        LEAF_DOMAIN,
        &set_id.to_le_bytes(),
        &leaf_index.to_le_bytes(),
        &[outcome],
        meta,
        salt,
    ])
    .to_bytes()
}

/// node = sha256(0x01 || left || right)
pub fn node_hash(left: &[u8; 32], right: &[u8; 32]) -> [u8; 32] {
    hashv(&[&[1u8], left, right]).to_bytes()
}

/// Index-ordered proof: at level k, bit k of leaf_index decides left/right.
pub fn merkle_root_from_proof(leaf: [u8; 32], leaf_index: u32, proof: &[[u8; 32]]) -> [u8; 32] {
    let mut cur = leaf;
    for (k, sib) in proof.iter().enumerate() {
        cur = if (leaf_index >> k) & 1 == 0 {
            node_hash(&cur, sib)
        } else {
            node_hash(sib, &cur)
        };
    }
    cur
}

/// picks = sha256("beagly:picks:v1" || round_id u64 LE || player(32) || mask u16 LE || salt(32))
pub fn picks_hash(round_id: u64, player: &[u8; 32], mask: u16, salt: &[u8; 32]) -> [u8; 32] {
    hashv(&[
        PICKS_DOMAIN,
        &round_id.to_le_bytes(),
        player,
        &mask.to_le_bytes(),
        salt,
    ])
    .to_bytes()
}

/// seed = sha256("beagly:draw:v1" || round_id u64 LE || seed_slot u64 LE || slot_hash(32) || merkle_root(32))
pub fn draw_seed(
    round_id: u64,
    seed_slot: u64,
    slot_hash: &[u8; 32],
    merkle_root: &[u8; 32],
) -> [u8; 32] {
    hashv(&[
        DRAW_DOMAIN,
        &round_id.to_le_bytes(),
        &seed_slot.to_le_bytes(),
        slot_hash,
        merkle_root,
    ])
    .to_bytes()
}

/// r_i = u64 LE of sha256(seed || i u8)[0..8]
pub fn draw_rand(seed: &[u8; 32], i: u8) -> u64 {
    let h = hashv(&[seed, &[i]]).to_bytes();
    let mut b = [0u8; 8];
    b.copy_from_slice(&h[0..8]);
    u64::from_le_bytes(b)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(b: &[u8]) -> String {
        b.iter().map(|x| format!("{:02x}", x)).collect()
    }

    /// Golden vectors, identical to packages/shared/src/hash.test.ts.
    #[test]
    fn golden_vectors_match_typescript() {
        let meta = card_meta_hash(&[1u8; 32], &[2u8; 32], &[3u8; 32], 1);
        let leaf = leaf_hash(7, 5, 1, &meta, &[4u8; 32]);
        let seed = draw_seed(42, 1000, &[5u8; 32], &[6u8; 32]);
        assert_eq!(
            hex(&meta),
            "6e4b03bc0a4abd7e9e751fa33ddb292d87db7f826729fca7ec470887fa95ccff"
        );
        assert_eq!(
            hex(&leaf),
            "a158549a8fe32d78cb972daee5bf26b44b2f77fdf6c65aa0ae416b5e09fe4bf8"
        );
        assert_eq!(
            hex(&picks_hash(42, &[9u8; 32], 0b10110, &[4u8; 32])),
            "ce19e24b2f40fda3c420834cf8190076c9558790db3a8095240352e91998d547"
        );
        assert_eq!(
            hex(&seed),
            "96bd8f7538515458136a3ab760c760bf32b848b0cab910cb55821fc5b1d14c06"
        );
        assert_eq!(draw_rand(&seed, 0), 4660921518984852641);
        assert_eq!(
            hex(&merkle_root_from_proof(leaf, 5, &[[7u8; 32], [8u8; 32]])),
            "ced6e23455b3aeba43252072fa65c4a7542fc03257f8e0d38dbfcfbe2f2893fc"
        );
    }
}
