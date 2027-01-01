#![no_std]

use interface::{GuardError, OracleClient, PriceSource, Quote, DECIMALS};
use soroban_sdk::{contract, contractimpl, contracttype, symbol_short, Address, Env, Vec};

const BPS: i128 = 10_000;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub sources: Vec<Address>,
    pub max_age: u64,
    pub max_spread_bps: u32,
}

fn save(env: &Env, config: Config) -> Result<(), GuardError> {
    let ids = &config.sources;
    if ids.len() != 3
        || ids.get(0) == ids.get(1)
        || ids.get(0) == ids.get(2)
        || ids.get(1) == ids.get(2)
        || ids.iter().any(|id| {
            id == env.current_contract_address()
                || !matches!(id.executable(), Some(soroban_sdk::Executable::Wasm(_)))
        })
    {
        return Err(GuardError::InvalidSources);
    }
    if i128::from(config.max_spread_bps) > BPS {
        return Err(GuardError::InvalidSpreadLimit);
    }
    env.storage()
        .instance()
        .set(&symbol_short!("config"), &config);
    Ok(())
}

#[contract]
pub struct Guard;

#[contractimpl]
impl Guard {
    pub fn __constructor(env: Env, admin: Address, config: Config) -> Result<(), GuardError> {
        env.storage()
            .instance()
            .set(&symbol_short!("admin"), &admin);
        save(&env, config)
    }

    pub fn configure(env: Env, config: Config) -> Result<(), GuardError> {
        let admin: Address = env
            .storage()
            .instance()
            .get(&symbol_short!("admin"))
            .unwrap();
        admin.require_auth();
        save(&env, config)
    }

    pub fn config(env: Env) -> Config {
        env.storage()
            .instance()
            .get(&symbol_short!("config"))
            .unwrap()
    }
}

fn normalize(q: Quote) -> Result<i128, GuardError> {
    let shift = DECIMALS
        .checked_sub(q.decimals)
        .ok_or(GuardError::UnsupportedDecimals)?;
    // shift <= 18. Never round a source down to zero or wrap the product.
    q.price
        .checked_mul(10_i128.pow(shift))
        .ok_or(GuardError::PriceOverflow)
}

#[contractimpl]
impl PriceSource for Guard {
    fn price(env: Env) -> Result<i128, GuardError> {
        let config = Self::config(env.clone());
        let now = env.ledger().timestamp();
        let mut prices = [0_i128; 3];
        let mut n = 0;
        for id in config.sources {
            // A recoverable oracle failure, malformed response or empty feed loses its vote.
            if let Ok(Ok(Some(q))) = OracleClient::new(&env, &id).try_read() {
                if q.price > 0 && q.timestamp <= now && now - q.timestamp <= config.max_age {
                    prices[n] = normalize(q)?;
                    n += 1;
                }
            }
        }
        if n < 2 {
            return Err(GuardError::InsufficientFresh);
        }
        prices[..n].sort_unstable();
        let low = prices[0];
        let gap = prices[n - 1] - low;
        let limit = i128::from(config.max_spread_bps);
        // floor(low * limit / 10_000), with each intermediate bounded by i128::MAX.
        let allowed = (low / BPS) * limit + (low % BPS) * limit / BPS;
        if gap > allowed {
            return Err(GuardError::SpreadExceeded);
        }
        Ok(if n == 2 { low + gap / 2 } else { prices[1] })
    }
}

#[cfg(test)]
mod test;
