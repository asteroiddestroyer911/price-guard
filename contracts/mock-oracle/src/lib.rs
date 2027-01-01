#![no_std]

use interface::{Oracle, Quote};
use soroban_sdk::{contract, contractimpl, symbol_short, Address, Env};

#[contract]
pub struct MockOracle;

#[contractimpl]
impl MockOracle {
    pub fn __constructor(env: Env, admin: Address, decimals: u32) {
        let store = env.storage().instance();
        store.set(&symbol_short!("admin"), &admin);
        store.set(&symbol_short!("decimals"), &decimals);
    }

    /// Deliberately permits bad data for guard tests.
    pub fn set(env: Env, price: i128, timestamp: u64) {
        let store = env.storage().instance();
        let admin: Address = store.get(&symbol_short!("admin")).unwrap();
        admin.require_auth();
        let decimals = store.get(&symbol_short!("decimals")).unwrap();
        store.set(
            &symbol_short!("quote"),
            &Quote {
                price,
                timestamp,
                decimals,
            },
        );
    }
}

#[contractimpl]
impl Oracle for MockOracle {
    fn read(env: Env) -> Option<Quote> {
        env.storage().instance().get(&symbol_short!("quote"))
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use interface::OracleClient;
    use soroban_sdk::testutils::Address as _;

    #[test]
    fn only_constructor_admin_can_publish() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let id = env.register(MockOracle, (&admin, 8u32));
        let writer = MockOracleClient::new(&env, &id);
        let reader = OracleClient::new(&env, &id);
        assert_eq!(reader.read(), None);
        assert!(writer.try_set(&50, &42).is_err());
        assert_eq!(reader.read(), None);

        env.mock_all_auths();
        writer.set(&-1, &u64::MAX);
        assert_eq!(env.auths().len(), 1);
        assert_eq!(env.auths()[0].0, admin);
        assert_eq!(
            reader.read(),
            Some(Quote {
                price: -1,
                decimals: 8,
                timestamp: u64::MAX
            })
        );
    }
}
