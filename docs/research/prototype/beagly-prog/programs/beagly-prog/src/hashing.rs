//! Exact byte layouts shared with the TypeScript backend (packages/shared/src/hash.ts).
use solana_sha256_hasher::hashv;

pub const LEAF_DOMAIN: &[u8] = b"beagly:leaf:v1";
pub const META_DOMAIN: &[u8] = b"beagly:meta:v1";
pub const PICKS_DOMAIN: &[u8] = b"beagly:picks:v1";
pub const DRAW_DOMAIN: &[u8] = b"beagly:draw:v1";
pub const EMPTY_LEAF: [u8; 32] = [0u8; 32];

/// meta = sha256("beagly:meta:v1" || token_mint(32) || pool(32) || snapshot_sha256(32) || rule_version u16 LE)
pub fn card_meta_hash(token_mint: &[u8; 32], pool: &[u8; 32], snapshot_sha256: &[u8; 32], rule_version: u16) -> [u8; 32] {
    hashv(&[META_DOMAIN, token_mint, pool, snapshot_sha256, &rule_version.to_le_bytes()]).to_bytes()
}

/// leaf = sha256(0x00 || "beagly:leaf:v1" || set_id u32 LE || leaf_index u32 LE || outcome u8 || meta(32) || salt(32))
pub fn leaf_hash(set_id: u32, leaf_index: u32, outcome: u8, meta: &[u8; 32], salt: &[u8; 32]) -> [u8; 32] {
    hashv(&[&[0u8], LEAF_DOMAIN, &set_id.to_le_bytes(), &leaf_index.to_le_bytes(), &[outcome], meta, salt]).to_bytes()
}

/// node = sha256(0x01 || left || right)
pub fn node_hash(left: &[u8; 32], right: &[u8; 32]) -> [u8; 32] {
    hashv(&[&[1u8], left, right]).to_bytes()
}

/// Index-ordered proof: at level k, bit k of leaf_index decides left/right.
pub fn merkle_root_from_proof(leaf: [u8; 32], leaf_index: u32, proof: &[[u8; 32]]) -> [u8; 32] {
    let mut cur = leaf;
    for (k, sib) in proof.iter().enumerate() {
        cur = if (leaf_index >> k) & 1 == 0 { node_hash(&cur, sib) } else { node_hash(sib, &cur) };
    }
    cur
}

/// picks = sha256("beagly:picks:v1" || round_id u64 LE || player(32) || mask u16 LE || salt(32))
pub fn picks_hash(round_id: u64, player: &[u8; 32], mask: u16, salt: &[u8; 32]) -> [u8; 32] {
    hashv(&[PICKS_DOMAIN, &round_id.to_le_bytes(), player, &mask.to_le_bytes(), salt]).to_bytes()
}

/// seed = sha256("beagly:draw:v1" || round_id u64 LE || seed_slot u64 LE || slot_hash(32) || merkle_root(32))
pub fn draw_seed(round_id: u64, seed_slot: u64, slot_hash: &[u8; 32], merkle_root: &[u8; 32]) -> [u8; 32] {
    hashv(&[DRAW_DOMAIN, &round_id.to_le_bytes(), &seed_slot.to_le_bytes(), slot_hash, merkle_root]).to_bytes()
}

/// r_i = u64 LE of sha256(seed || i u8)[0..8]
pub fn draw_rand(seed: &[u8; 32], card_index: u8) -> u64 {
    let h = hashv(&[seed, &[card_index]]).to_bytes();
    u64::from_le_bytes(h[0..8].try_into().unwrap())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(b: &[u8]) -> String {
        b.iter().map(|x| format!("{:02x}", x)).collect()
    }

    /// Golden vectors; the TS implementation must print the same values.
    #[test]
    fn golden_vectors() {
        let mint = [1u8; 32];
        let pool = [2u8; 32];
        let snap = [3u8; 32];
        let salt = [4u8; 32];
        let meta = card_meta_hash(&mint, &pool, &snap, 1);
        let leaf = leaf_hash(7, 5, 1, &meta, &salt);
        let picks = picks_hash(42, &[9u8; 32], 0b10110, &salt);
        let seed = draw_seed(42, 1000, &[5u8; 32], &[6u8; 32]);
        let proof = [[7u8; 32], [8u8; 32]];
        let root = merkle_root_from_proof(leaf, 5, &proof);
        println!("meta  {}", hex(&meta));
        println!("leaf  {}", hex(&leaf));
        println!("picks {}", hex(&picks));
        println!("seed  {}", hex(&seed));
        println!("rand0 {}", draw_rand(&seed, 0));
        println!("root  {}", hex(&root));
    }
}
