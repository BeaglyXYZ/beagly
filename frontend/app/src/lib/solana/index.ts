// Wallet, session key and relayed transactions for the wallet modes (Quick, Battle Royale, admin, me).
//
// React (src/components/wallet/, import from there; client components only):
//   <WalletProvider>            wallet-provider.tsx  Wallet Standard client (@solana/kit-plugin-wallet).
//                               Put it in a route layout (see app/(game)/quick/layout.tsx), never in
//                               the root or (game) layout: Practice stays wallet-free.
//   useBeaglyWallet()           wallet-provider.tsx  { ready, status, wallets, connected, address,
//                               signer, walletName, connect(wallet), disconnect() }. `signer` is the
//                               wallet's TransactionSigner (owner of deposit / withdraw / set_session).
//   <WalletGate reason="…">     wallet-gate.tsx      renders children once connected, else a wallet list.
//   <WalletBar />               wallet-gate.tsx      "Phantom ABCD…WXYZ  [Disconnect]".
//   usePlayer(address)          use-player.ts        PlayerAccount + balances + session from devnet:
//                               { player, balances, session (KeyPairSigner | null), sessionStatus
//                               "none" | "expired" | "elsewhere" | "active", sessionExpiry, relayer,
//                               loading, error, refresh() }. `session` signs relayed txs (Royale picks).
//
// Plain modules (this folder):
//   chain.ts     rpc, gameConfig() (mint, poolToken, houseToken, relayer, Quick params), findAta,
//                walletBalances(owner), fetchPlayer(owner), playerPda, quickSet(), fetchDeal /
//                fetchDealAt, unpredicted(deal), isClosable(deal), nowSecs().
//   session.ts   newSession(wallet, now) → { signer, expiry } (kept "pending" in localStorage until
//                the chain shows it), sessionSigner(wallet, onchainKey), forgetSession(wallet),
//                SESSION_SECS (6 days), SESSION_LIMIT (1,000 tUSDC).
//   tx.ts        relayTx(relayer, ixs) → base64 with fee payer = relayer (any room tx: build the
//                instruction with the session signer, then relayTx); buildDepositTx, buildDealTx,
//                buildPredictTx; sendWithWallet(wallet, ixs) (wallet pays SOL, e.g. admin actions),
//                withdraw(wallet, amount), setSessionWithWallet; sideCode("RUG" | "RUN").
//   relay.ts     relayDeposit / relayDeal / relayPredict / quickDealCards, revealWhenSettled
//                (retries 403 not_revealed), errorText(e) (plain-language error + hint).
//   wallet-client.ts  getWalletClient() (the singleton behind <WalletProvider>).

export * from "./chain";
export * from "./relay";
export * from "./session";
export * from "./tx";
export { getWalletClient } from "./wallet-client";
