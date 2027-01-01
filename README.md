# Price Guard

A Soroban lending contract can ask **“Do these feeds agree enough to borrow?”** in one call. Price Guard checks three sources for one asset pair and returns a median or a typed error. The demo vault makes the decision visible on Stellar testnet without moving funds.

For a lending team, this keeps feed selection, freshness and spread checks in one contract. Losing one quote can still leave a usable price. A fresh outlier that breaks the spread limit blocks borrowing even if the other two agree.

## Verify the January 1, 2027 run

From the repository root, with Node.js 22.12 or newer and npm, run these read-only checks. No account or wallet is needed.

```sh
npm ci --ignore-scripts
npm run verify
npm run history
```

- `verify` fetches the five deployed Wasm modules, checks their hashes and constructor arguments, then checks all four price writes and both borrow calls through Stellar RPC. It compares transaction hashes, targets, arguments, returns, events and the borrow count.
- `history` checks just the two original vault decisions using [Horizon transaction results](https://developers.stellar.org/docs/data/apis/horizon/api-reference/resources/transactions/object). It compares the hash of each saved XDR return value and event list to the operation result from Horizon. This can work after [RPC transaction history](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getTransaction) expires, while Horizon retains the data.

| Mock quotes | Spread | Vault event | Successful borrows | Ledger |
| --- | ---: | --- | ---: | ---: |
| 100, 101, 102 | 2% | Approved at 101 | 1 | 6553780 |
| 100, 101, 140 | 40% | Rejected with code 4 | 1 | 6553782 |

Both Stellar transactions succeeded. The vault uses the guard client's `try_price` to catch recoverable failures. It returns a decision and publishes a `borrow` event containing `outcome` and `borrows`. Only `Approved` increments the counter. An integration must check the outcome before acting on a receipt.

- Approval [`cacb310ac175ac5c660e8c7757c155ae7e4a54c71837bf909b9f3dd40a651cdd`](https://horizon-testnet.stellar.org/transactions/cacb310ac175ac5c660e8c7757c155ae7e4a54c71837bf909b9f3dd40a651cdd)
- Rejection [`3ff7b36403ea97b113314d425d9fc6cf89c3315f51ff7d6b30c12b480c2fa930`](https://horizon-testnet.stellar.org/transactions/3ff7b36403ea97b113314d425d9fc6cf89c3315f51ff7d6b30c12b480c2fa930)

| Contract | Testnet ID |
| --- | --- |
| Guard | `CBLJS4GP6JRTHLDNOLMSN25ZOI3TPWQNJIUDNBMVYS7CSJWVYO6P6BO3` |
| Vault | `CBK2FL3YAJEVYLVSP2XXSOOYLHRKZKF4C4ERVY7MEX3FQXTBG6PAORNU` |
| Mock A, 2 decimals | `CB45W6LXTWKLANLLYYSSOZRS7JCBCE4HP3AAJ22QOINFDTUB2LCZF6MU` |
| Mock B, 7 decimals | `CDEYEL6CPKDXVQANY45A3KPBSOWNOVHZITRO4AY3LG4PDL4YSXFSSUF2` |
| Mock C, 8 decimals | `CA2FU3SIQYKTXWFCGKORUR64XF34TMKHDOYGYPAOSAH7HSXKBYN637EN` |

See [deployment receipts](evidence/deployment.json), [all demo transactions](evidence/demo.json) and [encoded decision data](evidence/decisions.json). The original quotes expire after ten minutes. A later live price query should fail with `InsufficientFresh` unless the feeds have been refreshed.

## Build and reproduce

Use [Stellar CLI 30.0.1](https://github.com/stellar/stellar-cli/releases/tag/v30.0.1), [Rust via rustup](https://rustup.rs/) and Node.js 22.12+. The lockfiles pin Soroban SDK 30.0.0 and JavaScript SDK 17.4.0. An npm override selects Axios 1.22.0 for the SDK to address [two](https://github.com/advisories/GHSA-6746-99mh-37fc) [advisories](https://github.com/advisories/GHSA-26pv-57r2-4g6r). Tested with Rust 1.101.0, Node 22.24.0 and npm 10.9.9 on Linux. See Stellar's [Protocol 30 versions](https://developers.stellar.org/docs/networks/software-versions).

```sh
rustup target add wasm32v1-none
stellar --version
npm ci --ignore-scripts
npm test
npm run build
```

The 14 native tests exercise authorization, invalid configurations, missing and malformed quotes, stale and future timestamps, nonpositive values, all six median orders, decimal conversion, overflow, spread boundaries and vault state. The build runs `stellar contract build --locked` and emits three optimized Wasm files under `target/wasm32v1-none/release/`. Compare the build hashes with `uploads` in the deployment receipts using the tested toolchain.

To deploy a fresh set of testnet instances from a clone and run both cases, use the same checkout for all three commands.

```sh
npm run deploy
npm run demo
npm run verify -- --local
```

1. Deploy creates a disposable testnet signer, requests Friendbot funding, uploads three modules and creates five instances. The private key stays in ignored `.local/admin.key` with owner-only permissions on Unix. Never share this directory or reuse the key outside testnet.
2. Each confirmed deployment is saved in `.local/deployment.json`. Deploy reuses recorded instances on a rerun. After a reset or Wasm change, move that JSON file aside before redeploying. If a transaction times out, check the printed hash before retrying.
3. Demo publishes new quotes using ledger time and sends both borrow calls. It checks the confirmed return values and writes `.local/demo.json`. Repeating it adds another approval. The final state deliberately contains the outlier. Avoid concurrent calls during the run.
4. The `--local` flag selects those two local files. Without it, verification uses the committed evidence. No rerun changes the submitted evidence.

## Contract behavior

The [shared interface](interface/src/lib.rs) defines `read() -> Option<Quote>` and `price() -> Result<i128, GuardError>`. Each [mock](contracts/mock-oracle/src/lib.rs) has immutable decimals and an admin-authorized `set(price, timestamp)`. The [guard](contracts/guard/src/lib.rs) validates the initial configuration and requires the original admin for `configure`. Call `config()` to inspect the sources and limits.

- Unix seconds are compared with the ledger timestamp. Age equal to the limit is valid. The demo uses 600 seconds and 200 basis points. Empty responses, recoverable call or decoding failures, future quotes, stale quotes and prices at or below zero lose their vote.
- Fresh positive values are scaled to **18 decimals** with checked integer multiplication. Unsafe scales fail the whole read. Keep prices as integers or JavaScript `BigInt` throughout. The raw approved price is `101000000000000000000`.
- At least two valid quotes must remain. The inclusive spread check is `high - low <= floor(low × max_spread_bps / 10000)`. Quotient and remainder arithmetic avoid overflowing the product. Three values return the middle one. Two return `low + floor((high - low) / 2)`.
- The [vault](contracts/vault/src/lib.rs) exposes `borrow()` and `borrows()`. A typed guard error yields `Rejected(code)`. Unexpected recoverable failures or nonpositive guard outputs yield `GuardUnavailable`. A full counter yields `CounterFull`.

| Code | Guard error | Cause |
| ---: | --- | --- |
| 1 | InvalidSources | Requires exactly three distinct, deployed Wasm contracts other than the guard |
| 2 | InvalidSpreadLimit | Limit above 10,000 bps |
| 3 | InsufficientFresh | Fewer than two valid quotes |
| 4 | SpreadExceeded | Gap above the configured limit |
| 5 | UnsupportedDecimals | More than 18 decimals on a fresh positive quote |
| 6 | PriceOverflow | Scaled price exceeds signed i128 |

## Limits

All three feeds are admin-controlled mocks for the same assumed pair. They demonstrate different precisions and failure modes. They provide no independent market data, asset identity checks or protection against a dishonest admin. A production integration would need independent adapters and a policy for source and admin risk.

The vault is a public counter with no assets, borrower balances, collateral, liquidations or repayment. Unrecoverable host failures such as resource exhaustion can still abort a transaction without an event. The contracts have no automatic TTL renewal. [Testnet resets](https://developers.stellar.org/docs/networks) and history retention can invalidate references. Use a fresh deployment if the original data is unavailable.
