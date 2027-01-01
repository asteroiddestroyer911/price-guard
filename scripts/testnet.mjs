import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  BASE_FEE, Keypair, Networks, rpc, scValToNative, TransactionBuilder,
} from '@stellar/stellar-sdk';

export const server = new rpc.Server('https://soroban-testnet.stellar.org', { timeout: 30000 });

export async function checkNetwork() {
  const network = await server.getNetwork();
  assert.equal(network.passphrase, Networks.TESTNET);
  assert.ok(Number(network.protocolVersion) >= 30, 'Requires Protocol 30');
}

// This disposable account is local to the checkout. Only its public ID leaves this machine.
export async function signer(create = false) {
  await checkNetwork();
  const path = '.local/admin.key';
  if (!existsSync(path)) {
    if (!create) throw new Error('Run npm run deploy in this checkout first.');
    mkdirSync('.local', { recursive: true, mode: 0o700 });
    writeFileSync(path, Keypair.random().secret(), { flag: 'wx', mode: 0o600 });
  }
  let key;
  try {
    key = Keypair.fromSecret(readFileSync(path, 'utf8').trim());
  } catch {
    throw new Error('Cannot load the local testnet signer.');
  }
  if (create) {
    try {
      await server.getAccount(key.publicKey());
    } catch (err) {
      if (!/not found|not exist/i.test(err.message)) throw err;
      await server.requestAirdrop(key.publicKey(), 'https://friendbot.stellar.org');
    }
  }
  return key;
}

export function save(path, data) {
  const body = JSON.stringify(data, (_, v) => typeof v === 'bigint' ? String(v) : v, 2);
  writeFileSync(path + '.tmp', body + '\n');
  renameSync(path + '.tmp', path);
}

export function load(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export async function submit(key, operation, label) {
  const account = await server.getAccount(key.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE, networkPassphrase: Networks.TESTNET,
  }).addOperation(operation).setTimeout(120).build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(key);
  const { status, hash } = await server.sendTransaction(prepared);
  if (!['PENDING', 'DUPLICATE'].includes(status)) {
    throw new Error(`${label} submission: ${status} (${hash})`);
  }
  console.log(label, hash);
  for (let i = 0; i < 45; i++) {
    await sleep(1500);
    const receipt = await server.getTransaction(hash);
    if (receipt.status === 'NOT_FOUND') continue;
    assert.equal(receipt.status, 'SUCCESS', `${label} failed: ${hash}`);
    return { hash, ledger: receipt.ledger, value: scValToNative(receipt.returnValue) };
  }
  throw new Error(`Inclusion unknown. Check ${hash} before retrying.`);
}
