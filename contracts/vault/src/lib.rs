#![no_std]

use interface::GuardClient;
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, symbol_short, Address, Env,
};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Outcome {
    Approved(i128),
    Rejected(u32),
    GuardUnavailable,
    CounterFull,
}

#[contractevent(topics = ["borrow"])]
pub struct BorrowDecision {
    pub outcome: Outcome,
    pub borrows: u64,
}

#[contract]
pub struct Vault;

#[contractimpl]
impl Vault {
    pub fn __constructor(env: Env, guard: Address) {
        env.storage()
            .instance()
            .set(&symbol_short!("guard"), &guard);
    }

    pub fn borrows(env: Env) -> u64 {
        env.storage()
            .instance()
            .get(&symbol_short!("borrows"))
            .unwrap_or(0)
    }

    /// One demo borrow per approval. A rejected decision must not revert its event.
    pub fn borrow(env: Env) -> Outcome {
        let store = env.storage().instance();
        let guard: Address = store.get(&symbol_short!("guard")).unwrap();
        let mut borrows = Self::borrows(env.clone());
        let outcome = match GuardClient::new(&env, &guard).try_price() {
            Ok(Ok(price)) if price > 0 => match borrows.checked_add(1) {
                Some(next) => {
                    borrows = next;
                    store.set(&symbol_short!("borrows"), &next);
                    Outcome::Approved(price)
                }
                None => Outcome::CounterFull,
            },
            Err(Ok(reason)) => Outcome::Rejected(reason as u32),
            _ => Outcome::GuardUnavailable,
        };
        BorrowDecision {
            outcome: outcome.clone(),
            borrows,
        }
        .publish(&env);
        outcome
    }
}

#[cfg(test)]
mod test;
