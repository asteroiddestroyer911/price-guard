#![no_std]

use soroban_sdk::{contractclient, contracterror, contracttype, Env};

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

pub const DECIMALS: u32 = 18;

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum GuardError {
    InvalidSources = 1,
    InvalidSpreadLimit = 2,
    InsufficientFresh = 3,
    SpreadExceeded = 4,
    UnsupportedDecimals = 5,
    PriceOverflow = 6,
}

#[contractclient(name = "GuardClient")]
pub trait PriceSource {
    fn price(env: Env) -> Result<i128, GuardError>;
}
