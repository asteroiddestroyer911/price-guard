// Check the original two decisions while Horizon has results, even after RPC history expires.
import assert from 'node:assert/strict';
import { Contract, hash, humanizeEvents, Networks, scValToNative, Transaction, xdr } from '@stellar/stellar-sdk';
import { load } from './testnet.mjs';

const run = load('evidence/demo.json');
const decisions = load('evidence/decisions.json');
const call = new Contract(run.vault).call('borrow').body.value.hostFunction;

for (const [name, outcome] of [
  ['approved', ['Approved', 101n * 10n ** 18n]],
  ['rejected', ['Rejected', 4]],
]) {
  const record = run[name];
  const url = 'https://horizon-testnet.stellar.org/transactions/' + record.hash;
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  assert.ok(response.ok, `Horizon ${response.status} at ${url}`);
  const data = await response.json();
  assert.equal(data.successful, true);
  assert.equal(data.ledger, record.ledger);
  const tx = new Transaction(data.envelope_xdr, Networks.TESTNET);
  assert.equal(Buffer.from(tx.hash()).toString('hex'), record.hash);
  assert.equal(tx.operations.length, 1);
  assert.deepEqual(tx.operations[0].func.toXdr(), call.toXdr());

  // The operation result commits to the serialized return value and contract events.
  const result = xdr.TransactionResult.fromXdr(data.result_xdr, 'base64').result;
  assert.equal(result.type, 'txSuccess');
  const invocation = result.value[0].value.value;
  assert.equal(invocation.type, 'invokeHostFunctionSuccess');
  const details = xdr.InvokeHostFunctionSuccessPreImage.fromXdr(decisions[name], 'base64');
  assert.deepEqual(Buffer.from(hash(details.toXdr())), Buffer.from(invocation.value.toBytes()));
  assert.deepEqual(scValToNative(details.returnValue), outcome);
  const events = humanizeEvents(details.events);
  assert.equal(events.length, 1);
  assert.equal(events[0].contractId, run.vault);
  assert.deepEqual(events[0].topics, ['borrow']);
  assert.deepEqual(events[0].data, { outcome, borrows: 1n });
  console.log('Horizon result matched', record.hash, events[0].data);
}
