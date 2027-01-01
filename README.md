# Price Guard

**[Try the live Stellar testnet sandbox](https://asteroiddestroyer911.github.io/price-guard/)** · No wallet required · Mock prices · No real loans

Price Guard helps lenders block borrowing when oracle prices are stale or disagree. A Soroban vault can call one guard for a median or a typed error.

## Web sandbox

Select a scenario, wait for confirmation, then click **Borrow**. Repeat with the other scenarios. The first screen is a preview. Clicking Borrow first publishes normal prices automatically. Every confirmed write and decision has a transaction link in the page's history.

| Scenario | What the guard sees | Verified vault decision |
| --- | --- | --- |
| Normal prices | $100, $101, $102. Spread equals the inclusive 2% limit. | [Approved at $101](https://horizon-testnet.stellar.org/transactions/9db5c6ab4bd643e9cdedc356f8edd1fdf41a33f0536a2ca8edc08e50e37953b5) |
| Manipulated price | Feed C jumps to $140. The median is still $101, but the 40% spread blocks the price. | [Rejected, code 4](https://horizon-testnet.stellar.org/transactions/e08e2fbb314d999e07b7828e37579c5a7e81cd812409287eb7ff1e371d4e51f4) |
| Stale prices | Feeds B and C are 15 minutes old. Only A is inside the 10-minute limit. | [Rejected, code 3](https://horizon-testnet.stellar.org/transactions/d8f3b4bbaa8519b02e566afa1fd5c5e9ef47bdd0b832fc927cd6705b571cbe88) |

Two browser sessions submitted the first two borrows in the **same ledger, 6553983**. Each received the decision for its own prices. Run `npm ci --ignore-scripts` followed by `npm run verify:web` to check the six Wasm hashes, scenario timestamps, signers, return values and vault events against testnet RPC while its history is available. [Browser transaction hashes](evidence/web.json) include both Friendbot funding transactions.

### Architecture

1. The [static client](web/app.js) creates a random key in tab memory on the first action. Friendbot funds its public address. The browser signs locally and sends only testnet transactions. Reloading discards the key and tab history. No admin key or signing service is required by the page.
2. Any visitor can sign `Sandbox.set(visitor, prices, stale)`. The [controller](contracts/sandbox/src/lib.rs) writes three dedicated mock instances and stores a temporary snapshot keyed by the authenticated visitor. It reads ledger time on every scenario, subtracting 900 seconds from B and C only for the stale case. Selecting a scenario again refreshes it.
3. `Sandbox.borrow(visitor)` restores that visitor's exact quotes and original timestamps, then calls the vault in the same transaction. The vault asks the guard to read the three mocks. Another visitor's set cannot intervene. The mock state and approval counter are shared. Direct calls outside the controller bypass this session isolation.
4. Only the deployer can bind the controller once and configure the sandbox guard. The controller owns the dedicated mock setters. The original CLI contracts remain separate. The UI computes the displayed feed median and spread from confirmed snapshot data, estimates ages from ledger close time, and takes the decision from the confirmed vault return.

| Open testnet sandbox | Contract ID |
| --- | --- |
| Controller | `CD3SZZ4ZCCWLIV7KC36K3WMRKBKA62WAMP6HKSL5YJHLA2IVKZQ5IFR2` |
| Guard | `CAMR4PKK4TCCXCWPKFJPMGFEESAWOG4DB775HRP373U4O5EASEOS23EZ` |
| Vault | `CCISUIXTRCQJ2WCFRIU5WB44AWDGEAI6SXNO2KPOZH44ITOSMUR5YCZN` |
| Mock A | `CBGAJJ6VGDEEO3O6ATL3B2H5W74NKGCYLFNPGKFI3275ULRPKWRUXZ5Q` |
| Mock B | `CBE3IM3XBYTICAZQC2ARXE3KR7OK73YVXR3T3XN2AZAD5VVECR3VZTQN` |
| Mock C | `CCARKUC7M4B4F2P3EQP363AUGF7SX6KP4UPVYZVDZYPCQFJNG5BS3SE2` |

[Sandbox deployment receipts](evidence/sandbox.json) include uploads, constructors and binding. The open sandbox is **unaudited**. Anyone can submit arbitrary mock prices. Never use these feeds for real transactions. Friendbot and public RPC can be slow or rate-limited. A delayed confirmation can still land on chain. Check the link before retrying. If a temporary snapshot expires, choose a scenario again.

### Run the page locally

With Node.js 22.12+ and Python 3, run the following in a fresh clone. Open [localhost:4173](http://127.0.0.1:4173/). This uses the deployed sandbox.

```sh
npm ci --ignore-scripts
npm run web
python3 -m http.server 4173 --bind 127.0.0.1 --directory dist
```

To recreate the sandbox, build the contracts as described below, run `npm run sandbox`, then `npm run web -- --local`. This selects the new IDs from `.local/sandbox.json`. For GitHub Pages publish only the contents of `dist/` to the root of `gh-pages`. The build includes the pinned SDK and fonts locally. The site has no server or database.

## Original CLI demo · January 1, 2027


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

The 16 native tests exercise authorization, invalid configurations, missing and malformed quotes, stale and future timestamps, nonpositive values, all six median orders, decimal conversion, overflow, spread boundaries vault state, sandbox permissions and interleaved visitors. The build runs `stellar contract build --locked` and emits four optimized Wasm files under `target/wasm32v1-none/release/`. Compare the build hashes with `uploads` in the deployment receipts using the tested toolchain.

To deploy a fresh set of testnet instances from a clone and run both cases, use the same checkout for all three commands.

```sh
npm run deploy
npm run demo
npm run verify -- --local
```

1. Deploy creates a disposable testnet signer, requests Friendbot funding, uploads three modules and creates five instances. The private key stays in ignored `.local/admin.key` with owner-only permissions on Unix. Never share this directory or reuse the key outside testnet.
2. Each confirmed deployment is saved in `.local/deployment.json`. Deploy reuses recorded instances on a rerun. After a reset or Wasm change, move that JSON file aside before redeploying. If a transaction times out, check the printed hash before retrying.
3. Demo refreshes all three quotes using the latest ledger time before each borrow. The original recorded run reused two fresh quotes for the second case. The verifier accepts both formats. It checks the confirmed return values and writes `.local/demo.json`. Repeating it adds another approval. The final state deliberately contains the outlier. Avoid concurrent calls during the run.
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

In the CLI deployment, all three feeds are admin-controlled mocks for the same assumed pair. They demonstrate different precisions and failure modes. They provide no independent market data, asset identity checks or protection against a dishonest admin. A production integration would need independent adapters and a policy for source and admin risk.

- A single feed can block borrowing: a large spread, price overflow or
  unsupported decimals makes the guard reject instead of outvoting it.
  This fails closed but affects availability.
- The demo vault has no borrower authentication or funds. A real lending
  integration must add both safely.

The vault is a public counter with no assets, borrower balances, collateral, liquidations or repayment. Unrecoverable host failures such as resource exhaustion can still abort a transaction without an event. The contracts have no automatic TTL renewal. [Testnet resets](https://developers.stellar.org/docs/networks) and history retention can invalidate references. Use a fresh deployment if the original data is unavailable.
