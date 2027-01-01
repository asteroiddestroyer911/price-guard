import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { Address, Contract, nativeToScVal as sc, Operation, StrKey } from '@stellar/stellar-sdk';
import { load, save, signer, submit } from './testnet.mjs';

const key = await signer(true);
const admin = new Address(key.publicKey());
const sandbox = process.argv.includes('--sandbox');
const file = sandbox ? '.local/sandbox.json' : '.local/deployment.json';
const state = existsSync(file) ? load(file) : {
  network: 'testnet', admin: key.publicKey(), decimals: [2, 7, 8],
  maxAge: 600, maxSpreadBps: 200, uploads: {}, contracts: {},
};
assert.equal(state.admin, key.publicKey(), 'Local deployment owner mismatch');

// Checkpoint each confirmed receipt. One upload serves all three oracle instances.
const modules = ['mock_oracle', 'guard', 'vault'];
if (sandbox) modules.push('sandbox');
for (const name of modules) {
  const wasm = readFileSync(`target/wasm32v1-none/release/${name}.wasm`);
  const expected = createHash('sha256').update(wasm).digest('hex');
  if (!state.uploads[name]) {
    const { hash, ledger, value } = await submit(key, Operation.uploadContractWasm({ wasm }), 'upload ' + name);
    state.uploads[name] = { hash, ledger, wasmHash: Buffer.from(value).toString('hex') };
    save(file, state);
  }
  assert.equal(state.uploads[name].wasmHash, expected, 'Wasm changed. Move .local/deployment.json aside to redeploy.');
}

async function deploy(name, code, constructorArgs) {
  if (!state.contracts[name]) {
    const op = Operation.createCustomContract({
      address: admin, wasmHash: Buffer.from(state.uploads[code].wasmHash, 'hex'), constructorArgs,
    });
    const { hash, ledger, value: id } = await submit(key, op, 'deploy ' + name);
    assert.ok(StrKey.isValidContract(id));
    state.contracts[name] = { id, hash, ledger };
    save(file, state);
  }
  console.log(name, state.contracts[name].id);
  return new Address(state.contracts[name].id);
}

const writer = sandbox ? await deploy('sandbox', 'sandbox', [admin.toScVal()]) : admin;
const sources = [];
for (const [index, decimals] of state.decimals.entries()) {
  sources.push(await deploy('oracle' + index, 'mock_oracle', [
    writer.toScVal(), sc(decimals, { type: 'u32' }),
  ]));
}
const config = sc(new Map([
  ['max_age', sc(state.maxAge, { type: 'u64' })],
  ['max_spread_bps', sc(state.maxSpreadBps, { type: 'u32' })],
  ['sources', sc(sources)],
]), { type: ['symbol', null] });
const guard = await deploy('guard', 'guard', [admin.toScVal(), config]);
const vault = await deploy('vault', 'vault', [guard.toScVal()]);
if (sandbox && !state.binding) {
  const targets = sc(new Map([['feeds', sc(sources)], ['vault', vault.toScVal()]]),
    { type: ['symbol', null] });
  const op = new Contract(writer.toString()).call('bind', targets);
  state.binding = await submit(key, op, 'bind sandbox');
  save(file, state);
}
console.log('Deployment saved to', file);
