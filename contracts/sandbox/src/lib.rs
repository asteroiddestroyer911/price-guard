#![no_std]

//! Open testnet demo only. This controller owns three dedicated mocks, never the guard.
use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, symbol_short, vec,
    Address, Env, Val,
};

#[contractclient(name = "Writer")]
pub trait MockWriter {
    fn set(env: Env, price: i128, timestamp: u64);
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Snapshot {
    // Raw amounts, in each feed's native precision.
    pub prices: (i128, i128, i128),
    pub timestamps: (u64, u64, u64),
}

#[contracttype]
#[derive(Clone)]
pub struct Targets {
    pub feeds: (Address, Address, Address),
    pub vault: Address,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum SandboxError {
    NotBound = 1,
    AlreadyBound = 2,
    NoScenario = 3,
}

#[contract]
pub struct Sandbox;

fn targets(env: &Env) -> Result<Targets, SandboxError> {
    env.storage()
        .instance()
        .get(&symbol_short!("targets"))
        .ok_or(SandboxError::NotBound)
}

fn write(env: &Env, targets: &Targets, s: &Snapshot) {
    let (a, b, c) = &targets.feeds;
    Writer::new(env, a).set(&s.prices.0, &s.timestamps.0);
    Writer::new(env, b).set(&s.prices.1, &s.timestamps.1);
    Writer::new(env, c).set(&s.prices.2, &s.timestamps.2);
}

#[contractimpl]
impl Sandbox {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage()
            .instance()
            .set(&symbol_short!("admin"), &admin);
    }

    // The mocks need this contract's ID at construction, so wiring is a one-time second step.
    pub fn bind(env: Env, targets: Targets) -> Result<(), SandboxError> {
        let store = env.storage().instance();
        let admin: Address = store.get(&symbol_short!("admin")).unwrap();
        admin.require_auth();
        if store.has(&symbol_short!("targets")) {
            return Err(SandboxError::AlreadyBound);
        }
        store.set(&symbol_short!("targets"), &targets);
        Ok(())
    }

    pub fn set(
        env: Env,
        visitor: Address,
        prices: (i128, i128, i128),
        stale: bool,
    ) -> Result<Snapshot, SandboxError> {
        visitor.require_auth();
        let now = env.ledger().timestamp();
        let earlier = if stale { now.saturating_sub(900) } else { now };
        let snapshot = Snapshot {
            prices,
            timestamps: (now, earlier, earlier),
        };
        write(&env, &targets(&env)?, &snapshot);
        env.storage().temporary().set(&visitor, &snapshot);
        Ok(snapshot)
    }

    /// Restore this visitor's exact quotes and evaluate in the same transaction.
    /// A competing write cannot intervene, and borrowing cannot refresh stale data.
    pub fn borrow(env: Env, visitor: Address) -> Result<Val, SandboxError> {
        visitor.require_auth();
        let snapshot: Snapshot = env
            .storage()
            .temporary()
            .get(&visitor)
            .ok_or(SandboxError::NoScenario)?;
        let t = targets(&env)?;
        write(&env, &t, &snapshot);
        Ok(env.invoke_contract(&t.vault, &symbol_short!("borrow"), vec![&env]))
    }
}

#[cfg(test)]
mod test;
