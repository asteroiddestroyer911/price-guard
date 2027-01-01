import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Address, humanizeEvents, Networks, scValToNative, Transaction } from '@stellar/stellar-sdk';
import { checkNetwork, load, server } from './testnet.mjs';

const { contracts, uploads } = load('evidence/sandbox.json');
const demo = load('evidence/web.json');
await checkNetwork();

for (const [name, {id}] of Object.entries(contracts)) {
  const wasm = await server.getContractWasmByContractId(id);
  const entry = uploads[name.startsWith('oracle') ? 'mock_oracle' : name];
  assert.equal(createHash('sha256').update(wasm).digest('hex'), entry.wasmHash);
  console.log(name, 'Wasm matched', id);
}

async function call(hash, method) {
  const receipt = await server.getTransaction(hash);
  assert.equal(receipt.status, 'SUCCESS', hash + ' is ' + receipt.status);
  const tx = new Transaction(receipt.envelopeXdr, Networks.TESTNET);
  assert.equal(Buffer.from(tx.hash()).toString('hex'), hash);
  assert.equal(tx.operations.length, 1);
  const invocation = tx.operations[0].func.value;
  assert.equal(Address.fromScAddress(invocation.contractAddress).toString(), contracts.sandbox.id);
  assert.equal(invocation.functionName.toString(), method);
  assert.equal(scValToNative(invocation.args[0]), tx.source);
  return { receipt, signer: tx.source, value: scValToNative(receipt.returnValue) };
}

const accounts = [];
for (const [name, outcome] of [
  ['normal', ['Approved', 101n * 10n ** 18n]],
  ['manipulated', ['Rejected', 4]],
  ['stale', ['Rejected', 3]],
]) {
  const update = await call(demo[name].set, 'set');
  const borrow = await call(demo[name].borrow, 'borrow');
  const time = BigInt(update.receipt.createdAt);
  const other = name === 'stale' ? time - 900n : time;
  assert.deepEqual(update.value.timestamps, [time, other, other]);
  assert.deepEqual(update.value.prices, [10000n,1010000000n,name === 'manipulated' ? 14000000000n : 10200000000n]);
  assert.equal(borrow.signer, update.signer);
  accounts.push(update.signer);
  assert.ok(borrow.receipt.ledger > update.receipt.ledger);
  assert.deepEqual(borrow.value, outcome);
  const event = humanizeEvents(borrow.receipt.events.contractEventsXdr.flat())
    .find(e => e.contractId === contracts.vault.id && e.topics[0] === 'borrow');
  assert.deepEqual(event.data.outcome, outcome);
  console.log(name, borrow.receipt.ledger, event.data);
}
assert.notEqual(accounts[0], accounts[1]);
assert.equal(accounts[0], accounts[2]);
