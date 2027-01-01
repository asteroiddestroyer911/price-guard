import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  Contract, humanizeEvents, nativeToScVal as sc, Networks, scValToNative, Transaction,
} from '@stellar/stellar-sdk';
import { checkNetwork, load, server } from './testnet.mjs';

const dir = process.argv.includes('--local') ? '.local' : 'evidence';
const deployment = load(dir + '/deployment.json');
const { contracts, uploads } = deployment;
const run = load(dir + '/demo.json');
assert.equal(run.vault, contracts.vault.id);
await checkNetwork();

const sources = [contracts.oracle0.id, contracts.oracle1.id, contracts.oracle2.id];
const args = {
  oracle0: [deployment.admin, deployment.decimals[0]],
  oracle1: [deployment.admin, deployment.decimals[1]],
  oracle2: [deployment.admin, deployment.decimals[2]],
  guard: [deployment.admin, {
    max_age: BigInt(deployment.maxAge), max_spread_bps: deployment.maxSpreadBps, sources,
  }],
  vault: [contracts.guard.id],
};
for (const [name, expectedArgs] of Object.entries(args)) {
  const id = contracts[name].id;
  const wasm = await server.getContractWasmByContractId(id);
  const code = name.startsWith('oracle') ? 'mock_oracle' : name;
  assert.equal(createHash('sha256').update(wasm).digest('hex'), uploads[code].wasmHash);
  const { receipt, func } = await confirmedOperation(contracts[name]);
  assert.equal(scValToNative(receipt.returnValue), id);
  assert.equal(func.type, 'hostFunctionTypeCreateContractV2');
  assert.deepEqual(func.value.constructorArgs.map(scValToNative), expectedArgs);
  console.log('Wasm and constructor matched', name, id);
}

// Verify the actual call (including its target and arguments), not just inclusion.
async function confirmedOperation(record) {
  const receipt = await server.getTransaction(record.hash);
  assert.equal(receipt.status, 'SUCCESS', `${record.hash}: ${receipt.status}. Check RPC history or rerun demo.`);
  assert.equal(receipt.ledger, record.ledger);
  const tx = new Transaction(receipt.envelopeXdr, Networks.TESTNET);
  assert.equal(Buffer.from(tx.hash()).toString('hex'), record.hash);
  assert.equal(tx.source, deployment.admin);
  assert.equal(tx.operations.length, 1);
  return { receipt, func: tx.operations[0].func };
}

async function confirm(record, operation) {
  const { receipt, func } = await confirmedOperation(record);
  assert.deepEqual(func.toXdr(), operation.body.value.hostFunction.toXdr());
  return receipt;
}

const updates = run.updates;
// The original evidence reused two feeds. New runs refresh all three per case.
const original = updates.length === 4;
assert.equal(updates.length, original ? 4 : 6);
const sequence = [...updates.slice(0, 3), run.approved, ...updates.slice(3), run.rejected];
for (let i = 1; i < sequence.length; ++i) {
  assert.ok(sequence[i].ledger > sequence[i - 1].ledger);
}

const prices = original ? [100, 101, 102, 140] : [100, 101, 102, 100, 101, 140];
for (const [i, units] of prices.entries()) {
  const index = original ? Math.min(i, 2) : i % 3;
  const update = updates[i];
  assert.equal(update.id, contracts['oracle' + index].id);
  assert.equal(BigInt(update.raw), BigInt(units) * 10n ** BigInt(deployment.decimals[index]));
  await confirm(update, new Contract(update.id).call('set',
    sc(BigInt(update.raw), { type: 'i128' }), sc(BigInt(update.timestamp), { type: 'u64' })));
}
console.log(updates.length, 'confirmed oracle writes');

async function decision(record, expected) {
  const receipt = await confirm(record, new Contract(run.vault).call('borrow'));
  const result = scValToNative(receipt.returnValue);
  assert.deepEqual(result, expected);
  assert.deepEqual(record.value, expected.map(v => typeof v === 'bigint' ? String(v) : v));
  const events = humanizeEvents(receipt.events.contractEventsXdr.flat())
    .filter(e => e.contractId === run.vault && e.topics[0] === 'borrow');
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].data.outcome, expected);
  console.log(record.hash, events[0].data);
  return events[0].data.borrows;
}

const count = await decision(run.approved, ['Approved', 101n * 10n ** 18n]);
assert.ok(count > 0n);
assert.equal(await decision(run.rejected, ['Rejected', 4]), count);
console.log('Verified both decisions. The rejection preserved the borrow count.');
