use super::*;
use guard::{Config, Guard};
use interface::GuardError;
use mock_oracle::{MockOracle, MockOracleClient};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    Vec,
};

#[test]
fn guard_denials_preserve_success_count() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(300);
    let admin = Address::generate(&env);
    let mut sources = Vec::new(&env);
    for _ in 0..3 {
        sources.push_back(env.register(MockOracle, (&admin, 18u32)));
    }
    let config = Config {
        sources: sources.clone(),
        max_age: 60,
        max_spread_bps: 200,
    };
    let guard = env.register(Guard, (&admin, config));
    let id = env.register(Vault, (&guard,));
    let client = VaultClient::new(&env, &id);
    assert_eq!(
        client.borrow(),
        Outcome::Rejected(GuardError::InsufficientFresh as u32)
    );
    assert_eq!(client.borrows(), 0);
    for (i, addr) in sources.iter().enumerate() {
        MockOracleClient::new(&env, &addr).set(&(100 + i as i128), &300);
    }
    assert_eq!(client.borrow(), Outcome::Approved(101));
    assert_eq!(client.borrows(), 1);
    MockOracleClient::new(&env, &sources.get(2).unwrap()).set(&103, &300);
    assert_eq!(
        client.borrow(),
        Outcome::Rejected(GuardError::SpreadExceeded as u32)
    );
    assert_eq!(client.borrows(), 1);
    env.ledger().set_timestamp(361);
    assert_eq!(
        client.borrow(),
        Outcome::Rejected(GuardError::InsufficientFresh as u32)
    );
    assert_eq!(client.borrows(), 1);
}

#[contract]
struct Stub;
#[contractimpl]
impl Stub {
    pub fn price(env: Env) -> i128 {
        i128::from(env.ledger().timestamp())
    }
}

#[test]
fn invalid_guard_or_full_counter_fails_closed() {
    let env = Env::default();
    let guard = env.register(Stub, ());
    let id = env.register(Vault, (&guard,));
    let client = VaultClient::new(&env, &id);
    env.ledger().set_timestamp(0);
    assert_eq!(client.borrow(), Outcome::GuardUnavailable);
    assert_eq!(client.borrows(), 0);
    env.as_contract(&id, || {
        env.storage()
            .instance()
            .set(&symbol_short!("borrows"), &u64::MAX)
    });
    env.ledger().set_timestamp(1);
    assert_eq!(client.borrow(), Outcome::CounterFull);
    assert_eq!(client.borrows(), u64::MAX);
}
