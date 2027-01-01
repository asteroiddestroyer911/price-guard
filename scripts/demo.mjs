import assert from 'node:assert/strict';
import { Contract, nativeToScVal as sc } from '@stellar/stellar-sdk';
import { load, save, server, signer, submit } from './testnet.mjs';

const key = await signer();
const { admin, contracts, decimals } = load('.local/deployment.json');
assert.equal(key.publicKey(), admin);
const vault = new Contract(contracts.vault.id);
const file = '.local/demo.json';
const run = { network: 'testnet', vault: contracts.vault.id, updates: [] };

async function publish(index, units) {
  const id = contracts['oracle' + index].id;
  const raw = BigInt(units) * 10n ** BigInt(decimals[index]);
  const timestamp = BigInt((await server.getLatestLedger()).closeTime);
  const op = new Contract(id).call('set', sc(raw, { type: 'i128' }), sc(timestamp, { type: 'u64' }));
  const { hash, ledger } = await submit(key, op, `oracle${index} = ${units}`);
  run.updates.push({ id, raw, timestamp, hash, ledger });
  save(file, run);
}

async function borrow(label, expected) {
  const receipt = await submit(key, vault.call('borrow'), label);
  run[label] = receipt;
  save(file, run);
  assert.deepEqual(receipt.value, expected);
  console.log('Confirmed at ledger', receipt.ledger, receipt.value);
}

await publish(0, 100);
await publish(1, 101);
await publish(2, 102);
await borrow('approved', ['Approved', 101n * 10n ** 18n]);
await publish(0, 100);
await publish(1, 101);
await publish(2, 140);
await borrow('rejected', ['Rejected', 4]);
console.log('Both decisions saved to', file);
