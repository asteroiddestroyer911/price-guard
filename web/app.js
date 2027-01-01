import config from './config.js';

const $ = id => document.getElementById(id);
const buttons = [...document.querySelectorAll('button')];
const scenarios = {
  normal: { label: 'Normal prices', prices: [100,101,102] },
  manipulated: { label: 'Manipulated price', prices: [100,101,140] },
  stale: { label: 'Stale prices', prices: [100,101,102] },
};
const historyBase = 'https://horizon-testnet.stellar.org/';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const short = value => value.slice(0,6) + '…' + value.slice(-6);
let sdk, rpc, contract, key, funded = false, busy = false;
let snapshot, selected = 'normal', decided = false, stage;
let clockOffset = 0;

function status(title, text, tone = '') {
  $('status').textContent = title;
  $('status').dataset.tone = tone;
  $('reason').textContent = text;
}

function journal(label, hash, state) {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw Error('Missing transaction ID');
  $('empty').hidden = true;
  const row = document.createElement('li');
  row.innerHTML = '<b></b><span></span><a target="_blank" rel="noopener"><code></code><svg><use href="#external"/></svg></a>';
  row.querySelector('b').textContent = label;
  row.querySelector('span').textContent = state;
  const link = row.querySelector('a');
  link.href = historyBase + 'transactions/' + hash;
  link.title = hash;
  link.querySelector('code').textContent = short(hash);
  $('log').prepend(row);
  $('log').scrollTop = 0;
  return text => { row.querySelector('span').textContent = text; };
}

for (const letter of 'ABC') {
  const row = document.createElement('div');
  row.className = 'feed';
  row.innerHTML = '<div class="identity"><span class="token">' + letter + '</span>Feed ' + letter +
    '</div><div class="price"></div><div class="age"><span class="badge"></span><span class="elapsed"></span></div>';
  $('feeds').append(row);
}

function render() {
  const prices = snapshot?.prices ?? scenarios[selected].prices;
  const now = Math.floor((Date.now() + clockOffset) / 1000);
  const usable = [];
  for (const [i, row] of [...$('feeds').children].entries()) {
    const age = snapshot ? Math.max(0, now - snapshot.timestamps[i]) : 0;
    const stale = age > config.maxAge;
    const high = selected === 'manipulated' && i === 2;
    if (!stale) usable.push(prices[i]);
    row.className = 'feed ' + (!snapshot ? 'preview' : stale ? 'expired' : high ? 'deviant' : '');
    row.querySelector('.price').textContent = '$' + prices[i].toFixed(2);
    row.querySelector('.badge').textContent = !snapshot ? 'Preview' : stale ? 'Stale' : high ? 'Outlier' : 'Fresh';
    row.querySelector('.elapsed').textContent = !snapshot ? '—' :
      (age >= 60 ? Math.floor(age/60) + 'm ' : '') + age % 60 + 's';
  }
  usable.sort((a,b) => a-b);
  const median = usable.length === 3 ? usable[1] : usable.length === 2 ? (usable[0]+usable[1])/2 : null;
  const spread = median ? 100 * (usable.at(-1) - usable[0]) / usable[0] : null;
  $('median').textContent = median ? '$' + median.toFixed(2) : '—';
  $('spread').textContent = median ? spread.toFixed(2) + '%' : '—';
  $('snapshot').textContent = snapshot ? usable.length + ' of 3 fresh' : 'Preview';
  if (!busy && !decided && !$('error').textContent) {
    if (!snapshot) status('Try a borrow', 'Choose a scenario or borrow now to load normal prices on testnet.');
    else if (!median) status('Too few fresh feeds', 'Borrow to test the guard. At least two prices must be 10 minutes old or newer.');
    else if (spread * 100 > config.maxSpreadBps) status('High spread', 'Feed C is far above the others. Borrow to test the 2% spread limit.');
    else status('Ready to borrow', 'All three prices are fresh. Borrow to check the median against the vault’s rules.');
  }
}

function loading(name, message) {
  stage = name;
  status(name, message, 'pending');
}

async function setup() {
  if (funded) return;
  loading('Funding account', 'Friendbot is funding a temporary account for this tab. No wallet needed.');
  key ??= sdk.Keypair.random();
  const address = key.publicKey();
  const network = await rpc.getNetwork();
  if (network.passphrase !== sdk.Networks.TESTNET) throw Error('Wrong network');
  const res = await fetch('https://friendbot.stellar.org/?addr=' + address, {signal: AbortSignal.timeout(35000)});
  const data = await res.json();
  let hash = data.hash;
  if (!res.ok || !hash) {
    // A timeout can occur after Friendbot already funded this key. Look up its creation.
    const txs = await fetch(historyBase + 'accounts/' + address + '/transactions?order=asc&limit=1',
      {signal: AbortSignal.timeout(12000)});
    if (!txs.ok) throw Error('Funding unavailable');
    hash = (await txs.json())._embedded.records[0]?.hash;
  }
  journal('Friendbot funding', hash, 'Funded');
  funded = true;
  $('account').textContent = short(address);
  $('account').title = address;
}

async function send(label, method, ...args) {
  await setup();
  const preparing = method === 'set';
  loading(preparing ? 'Setting prices' : 'Checking borrow', preparing
    ? 'Writing all three quotes with ledger timestamps.' : 'Restoring your quotes and asking the vault for a decision.');
  const account = await rpc.getAccount(key.publicKey());
  const tx = new sdk.TransactionBuilder(account, {fee: sdk.BASE_FEE, networkPassphrase: sdk.Networks.TESTNET})
    .addOperation(contract.call(method, new sdk.Address(key.publicKey()).toScVal(), ...args))
    .setTimeout(90).build();
  const ready = await rpc.prepareTransaction(tx);
  ready.sign(key);
  const hash = Array.from(ready.hash(), b => b.toString(16).padStart(2,'0')).join('');
  const update = journal(label, hash, 'Submitting');
  let state = 'Unknown';
  try {
    const sent = await rpc.sendTransaction(ready);
    if (!['PENDING','DUPLICATE'].includes(sent.status) || sent.hash !== hash) {
      state = 'Not accepted';
      throw Error('Submission failed');
    }
    update('Pending');
    loading('Confirming', label + ' submitted. Waiting for Stellar to close the ledger.');
    for (let i = 0; i < 35; i++) {
      await sleep(1500);
      const receipt = await rpc.getTransaction(hash);
      if (receipt.status === 'NOT_FOUND') continue;
      if (receipt.status !== 'SUCCESS') {
        state = 'Failed';
        throw Error('Transaction failed');
      }
      clockOffset = Number(receipt.createdAt) * 1000 - Date.now();
      const value = sdk.scValToNative(receipt.returnValue);
      update(preparing ? 'Confirmed' : value[0]);
      return value;
    }
    throw Error('Still pending');
  } catch (err) {
    update(state);
    if (state === 'Unknown') stage = 'Confirmation unknown';
    throw err;
  }
}

async function choose(name) {
  selected = name;
  snapshot = null;
  for (const button of document.querySelectorAll('[data-case]')) {
    button.setAttribute('aria-pressed', button.dataset.case === name);
  }
  render();
  const {label, prices} = scenarios[name];
  const raw = prices.map((price,i) => BigInt(price) * 10n ** BigInt(config.decimals[i]));
  const result = await send(label, 'set', sdk.nativeToScVal(raw, {type:'i128'}), sdk.nativeToScVal(name === 'stale'));
  if (raw.some((n,i) => result.prices[i] !== n)) throw Error('Unexpected prices');
  snapshot = {
    prices: result.prices.map((n,i) => Number(n / 10n ** BigInt(config.decimals[i]))),
    timestamps: result.timestamps.map(Number),
  };
}

async function borrow() {
  if (!snapshot) await choose(selected);
  const [outcome, value] = await send('Borrow', 'borrow');
  decided = true;
  if (outcome === 'Approved') {
    const price = Number(value / 10n ** 18n);
    status('Approved', 'The guard returned $' + price.toFixed(2) + '. The fresh prices were within the 2% spread limit.', 'ok');
  } else if (outcome === 'Rejected' && value === 4) {
    status('Rejected', 'The 40% spread exceeds the 2% limit. Feed C pushed the highest price to $140.', 'bad');
  } else if (outcome === 'Rejected' && value === 3) {
    status('Rejected', 'Fewer than two feeds were fresh. Prices older than 10 minutes are excluded.', 'bad');
  } else {
    status('Rejected', 'The vault could not accept a price. See the confirmed transaction for details.', 'bad');
  }
}

async function act(action) {
  if (busy) return;
  busy = true;
  decided = false;
  buttons.forEach(b => b.disabled = true);
  $('error').hidden = true;
  $('error').textContent = '';
  try {
    await action();
  } catch {
    const uncertain = stage === 'Confirmation unknown';
    status(uncertain ? stage : 'Try again', 'No borrow decision could be verified.', 'bad');
    $('error').hidden = false;
    $('error').textContent = uncertain ? 'Check the transaction link before retrying. Confirmation may be delayed.' :
      !funded ? 'Could not connect to testnet or fund this account. Wait a moment and retry your scenario.' :
      'Testnet could not complete this request. Select a scenario again to refresh your session.';
    snapshot = null;
  } finally {
    busy = false;
    buttons.forEach(b => b.disabled = false);
    render();
  }
}

window.addEventListener('DOMContentLoaded', () => {
  sdk = window.StellarSdk;
  if (!sdk) {
    status('Loading failed', 'Reload the page to retry loading the Stellar SDK.', 'bad');
    return;
  }
  rpc = new sdk.rpc.Server('https://soroban-testnet.stellar.org', {timeout: 30000});
  contract = new sdk.Contract(config.id);
  for (const b of buttons) {
    b.disabled = false;
    b.addEventListener('click', () => act(b.id === 'borrow' ? borrow : () => choose(b.dataset.case)));
  }
  render();
  setInterval(render, 1000);
});
