#!/usr/bin/env bash
# Deploys and upgrades the Beagly program with the BPF Upgradeable Loader (loader v3).
# The program always keeps an upgrade authority: this script never passes --final.
#
#   scripts/program.sh deploy     first deploy (program keypair -> program id)
#   scripts/program.sh upgrade    write a buffer, extend ProgramData if needed, upgrade in place
#   scripts/program.sh show       program id, upgrade authority, data length, last deploy slot
#
# --skip-feature-verify: solana-cli 3.0.x does not know devnet's SBPFv3 feature ids and rejects a
# v3 binary locally; the cluster still verifies the ELF when the loader deploys it.
# It does not build: the package.json scripts run `anchor build` first. Every value can be
# overridden from the environment (the e2e upgrade test points it at a local surfnet):
#
#   BEAGLY_CLUSTER            devnet | localhost | RPC URL           (default devnet)
#   BEAGLY_WS                 websocket URL when BEAGLY_CLUSTER is a custom URL
#   BEAGLY_DEPLOYER           fee payer keypair                      (~/.config/beagly/deployer.json)
#   BEAGLY_UPGRADE_AUTHORITY  upgrade authority keypair              (= BEAGLY_DEPLOYER)
#   BEAGLY_PROGRAM_KEYPAIR    program keypair, deploy only           (target/deploy/beagly-keypair.json)
#   BEAGLY_PROGRAM_ID         program id                             (address of the program keypair)
#   BEAGLY_SO                 program binary                         (target/deploy/beagly.so)
#   BEAGLY_MAX_LEN            ProgramData size at first deploy       (the binary size, see contract/CLAUDE.md)
#
# Keypairs live outside the repo and are never printed.
set -euo pipefail
export NO_DNA=1
cd "$(dirname "$0")/.."

cmd=${1:-}
CLUSTER=${BEAGLY_CLUSTER:-devnet}
DEPLOYER=${BEAGLY_DEPLOYER:-$HOME/.config/beagly/deployer.json}
UPGRADE_AUTHORITY=${BEAGLY_UPGRADE_AUTHORITY:-$DEPLOYER}
PROGRAM_KEYPAIR=${BEAGLY_PROGRAM_KEYPAIR:-target/deploy/beagly-keypair.json}
SO=${BEAGLY_SO:-target/deploy/beagly.so}

die() {
  echo "error: $*" >&2
  exit 1
}

url_args=(--url "$CLUSTER")
if [[ -n ${BEAGLY_WS:-} ]]; then url_args+=(--ws "$BEAGLY_WS"); fi
sol() { solana "${url_args[@]}" --keypair "$DEPLOYER" "$@"; }

if [[ -n ${BEAGLY_PROGRAM_ID:-} ]]; then
  PROGRAM_ID=$BEAGLY_PROGRAM_ID
else
  [[ -f $PROGRAM_KEYPAIR ]] || die "program keypair $PROGRAM_KEYPAIR not found (set BEAGLY_PROGRAM_ID)"
  PROGRAM_ID=$(solana address -k "$PROGRAM_KEYPAIR")
fi

# Returns one field of `solana program show --output json` for the program.
program_field() {
  sol program show "$PROGRAM_ID" --output json | node -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      const v = JSON.parse(s)[process.argv[1]];
      process.stdout.write(v === undefined || v === null ? "" : String(v));
    });' "$1"
}

check_binary() {
  [[ -f $SO ]] || die "$SO not found; run anchor build"
  [[ -f $DEPLOYER ]] || die "deployer keypair $DEPLOYER not found"
  [[ -f $UPGRADE_AUTHORITY ]] || die "upgrade authority keypair $UPGRADE_AUTHORITY not found"
  # The binary must declare the id it is deployed to, or every instruction fails with
  # DeclaredProgramIdMismatch.
  local declared
  declared=$(sed -n 's/^declare_id!("\(.*\)");/\1/p' programs/beagly/src/lib.rs)
  [[ $declared == "$PROGRAM_ID" ]] ||
    die "declare_id! is $declared but the program id is $PROGRAM_ID (run anchor keys sync and rebuild)"
  # The e2e test-only build must never reach a cluster we deploy to by hand.
  if LC_ALL=C grep -aq "beagly:upgrade-probe" "$SO" && [[ -z ${BEAGLY_ALLOW_PROBE:-} ]]; then
    die "$SO is the upgrade-probe test build; run a plain anchor build"
  fi
}

so_len() { wc -c <"$SO" | tr -d ' '; }

case $cmd in
deploy)
  check_binary
  if sol program show "$PROGRAM_ID" >/dev/null 2>&1; then
    die "program $PROGRAM_ID already exists on $CLUSTER; use upgrade"
  fi
  max_len=${BEAGLY_MAX_LEN:-$(so_len)}
  echo "Deploying $SO ($(so_len) bytes, max-len $max_len) to $PROGRAM_ID on $CLUSTER"
  sol program deploy "$SO" \
    --program-id "$PROGRAM_KEYPAIR" \
    --upgrade-authority "$UPGRADE_AUTHORITY" \
    --max-len "$max_len" \
    --skip-feature-verify \
    --use-rpc
  sol program show "$PROGRAM_ID"
  ;;
upgrade)
  check_binary
  authority=$(program_field authority)
  [[ -n $authority ]] || die "program $PROGRAM_ID not found on $CLUSTER (or it is final)"
  mine=$(solana address -k "$UPGRADE_AUTHORITY")
  [[ $authority == "$mine" ]] ||
    die "upgrade authority is $authority, not $mine (a multisig upgrades through its own flow; see contract/CLAUDE.md)"
  before_slot=$(program_field lastDeploySlot)
  have=$(program_field dataLen)
  need=$(so_len)
  if ((need > have)); then
    # `program upgrade` does not grow ProgramData by itself. The loader refuses an extension
    # under 10,240 bytes (MIN_EXTEND), so grow by the difference or 10 KiB, whichever is larger.
    grow=$((need - have))
    ((grow >= 10240)) || grow=10240
    echo "Extending ProgramData by $grow bytes ($have -> $((have + grow)), binary $need)"
    sol program extend "$PROGRAM_ID" "$grow"
  fi
  echo "Writing buffer from $SO ($need bytes)"
  buffer=$(sol program write-buffer "$SO" --buffer-authority "$UPGRADE_AUTHORITY" --skip-feature-verify --use-rpc --output json |
    node -e 'let s="";process.stdin.on("data",(d)=>(s+=d)).on("end",()=>process.stdout.write(JSON.parse(s).buffer))')
  [[ -n $buffer ]] || die "write-buffer returned no buffer address"
  echo "Buffer $buffer; if the upgrade fails, reclaim its rent with: solana program close $buffer"
  sol program upgrade "$buffer" "$PROGRAM_ID" --upgrade-authority "$UPGRADE_AUTHORITY"
  after_slot=$(program_field lastDeploySlot)
  ((after_slot > before_slot)) || die "last deploy slot did not move ($before_slot -> $after_slot)"
  # Compare the deployed bytes with the local binary (ProgramData may be longer: zero padding).
  dump=$(mktemp)
  trap 'rm -f "$dump"' EXIT
  sol program dump "$PROGRAM_ID" "$dump" >/dev/null
  local_hash=$(shasum -a 256 "$SO" | cut -d' ' -f1)
  chain_hash=$(head -c "$need" "$dump" | shasum -a 256 | cut -d' ' -f1)
  [[ $local_hash == "$chain_hash" ]] || die "deployed bytes differ from $SO"
  if [[ $(tail -c +"$((need + 1))" "$dump" | LC_ALL=C tr -d '\0' | wc -c | tr -d ' ') != 0 ]]; then
    die "ProgramData has non-zero bytes after the binary"
  fi
  echo "Upgraded $PROGRAM_ID on $CLUSTER"
  echo "  slot   $before_slot -> $after_slot"
  echo "  sha256 $local_hash ($need bytes)"
  ;;
show)
  sol program show "$PROGRAM_ID"
  ;;
*)
  echo "usage: $0 deploy|upgrade|show" >&2
  exit 2
  ;;
esac
