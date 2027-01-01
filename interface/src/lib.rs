#![no_std]

use soroban_sdk::{contractclient, contracttype, Env};

/// Price of one unit of the configured asset, scaled by 10^decimals.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quote {
    pub price: i128,
    pub decimals: u32,
    /// Unix seconds.
    pub timestamp: u64,
}

#[contractclient(name = "OracleClient")]
pub trait Oracle {
    fn read(env: Env) -> Option<Quote>;
}
