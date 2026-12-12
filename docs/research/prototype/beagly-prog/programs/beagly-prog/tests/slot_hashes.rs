use litesvm::LiteSVM;
use solana_pubkey::pubkey;

#[test]
fn slot_hashes_in_litesvm() {
    let id = pubkey!("SysvarS1otHashes111111111111111111111111111");
    let mut svm = LiteSVM::new();
    for step in [0u64, 50, 1000] {
        if step > 0 { svm.warp_to_slot(step); }
        match svm.get_account(&id) {
            Some(a) => {
                let n = u64::from_le_bytes(a.data[0..8].try_into().unwrap());
                let first = if n > 0 { u64::from_le_bytes(a.data[8..16].try_into().unwrap()) } else { 0 };
                println!("after warp {step}: len={} entries={} newest_slot={}", a.data.len(), n, first);
            }
            None => println!("after warp {step}: no SlotHashes account"),
        }
    }
}
