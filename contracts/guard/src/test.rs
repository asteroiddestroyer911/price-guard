use super::*;
use mock_oracle::{MockOracle, MockOracleClient};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    vec,
};

struct Fixture {
    env: Env,
    admin: Address,
    id: Address,
    ids: Vec<Address>,
}

impl Fixture {
    fn new(d: [u32; 3]) -> Self {
        let env = Env::default();
        env.ledger().set_timestamp(100);
        let admin = Address::generate(&env);
        let mut ids = Vec::new(&env);
        for scale in d {
            ids.push_back(env.register(MockOracle, (&admin, scale)));
        }
        let cfg = Config {
            sources: ids.clone(),
            max_age: 10,
            max_spread_bps: 100,
        };
        let id = env.register(Guard, (&admin, cfg));
        Self {
            env,
            admin,
            id,
            ids,
        }
    }

    fn guard(&self) -> GuardClient<'_> {
        GuardClient::new(&self.env, &self.id)
    }

    fn set(&self, i: u32, price: i128, time: u64) {
        self.env.mock_all_auths();
        MockOracleClient::new(&self.env, &self.ids.get(i).unwrap()).set(&price, &time);
    }

    fn error(&self, expected: GuardError) {
        assert_eq!(self.guard().try_price(), Err(Ok(expected)));
    }
}

#[test]
fn age_is_inclusive_and_future_is_invalid() {
    let f = Fixture::new([18; 3]);
    f.error(GuardError::InsufficientFresh);
    f.set(0, 100, 100);
    f.set(1, 100, 89);
    f.set(2, 100, 101);
    f.error(GuardError::InsufficientFresh);
    f.set(1, 100, 90);
    assert_eq!(f.guard().price(), 100);
    f.set(2, 100, u64::MAX);
    f.env.ledger().set_timestamp(101);
    f.error(GuardError::InsufficientFresh);
}

#[test]
fn nonpositive_quotes_do_not_vote() {
    let f = Fixture::new([18; 3]);
    f.set(0, i128::MIN, 100);
    f.set(1, 0, 100);
    f.set(2, 1, 100);
    f.error(GuardError::InsufficientFresh);
    f.set(1, 1, 100);
    assert_eq!(f.guard().price(), 1);
}

#[test]
fn normalizes_before_sort_and_checks_all_three() {
    let f = Fixture::new([2, 0, 18]);
    f.set(0, 10_050, 100);
    f.set(1, 100, 100);
    f.set(2, 101_000_000_000_000_000_000, 100);
    assert_eq!(f.guard().price(), 100_500_000_000_000_000_000);
    f.set(2, 101_000_000_000_000_000_001, 100);
    f.error(GuardError::SpreadExceeded);
}

#[test]
fn two_quotes_round_down_without_overflow() {
    let f = Fixture::new([18; 3]);
    f.set(0, i128::MAX, 100);
    f.set(2, i128::MAX - 3, 100);
    assert_eq!(f.guard().price(), i128::MAX - 2);
    f.set(2, 1, 100);
    f.error(GuardError::SpreadExceeded);
}

#[test]
fn unsafe_fresh_scales_fail_closed_even_with_quorum() {
    for (scale, err) in [
        (19, GuardError::UnsupportedDecimals),
        (u32::MAX, GuardError::UnsupportedDecimals),
        (17, GuardError::PriceOverflow),
    ] {
        let f = Fixture::new([18, 18, scale]);
        f.set(0, 5, 100);
        f.set(1, 5, 100);
        f.set(2, i128::MAX, 100);
        f.error(err);
        f.set(2, i128::MAX, 89);
        assert_eq!(f.guard().price(), 5);
    }
}

#[test]
fn config_auth_and_extremes() {
    let f = Fixture::new([18; 3]);
    let g = f.guard();
    let mut cfg = g.config();
    cfg.max_age = 0;
    cfg.max_spread_bps = 0;
    assert!(g.try_configure(&cfg).is_err());
    assert_eq!(g.config().max_age, 10);
    f.env.mock_all_auths();
    g.configure(&cfg);
    assert_eq!(f.env.auths()[0].0, f.admin);
    f.set(0, 7, 100);
    f.set(1, 7, 99);
    f.error(GuardError::InsufficientFresh);
    f.set(1, 7, 100);
    assert_eq!(g.price(), 7);
    f.set(1, 8, 100);
    f.error(GuardError::SpreadExceeded);
    cfg.max_spread_bps = 10_000;
    g.configure(&cfg);
    f.set(1, 14, 100);
    assert_eq!(g.price(), 10);
    f.set(1, 15, 100);
    f.error(GuardError::SpreadExceeded);
}

#[test]
fn invalid_config_is_atomic() {
    let f = Fixture::new([18; 3]);
    f.env.mock_all_auths();
    let g = f.guard();
    let original = g.config();
    let mut cfg = original.clone();
    cfg.max_spread_bps = 10_001;
    assert_eq!(
        g.try_configure(&cfg),
        Err(Ok(GuardError::InvalidSpreadLimit))
    );
    cfg.max_spread_bps = 0;
    let a = f.ids.get(0).unwrap();
    let b = f.ids.get(1).unwrap();
    for ids in [
        vec![&f.env, a.clone(), b.clone()],
        vec![&f.env, a.clone(), b.clone(), a.clone()],
        vec![&f.env, a.clone(), b.clone(), f.id.clone()],
        vec![&f.env, a.clone(), b.clone(), Address::generate(&f.env)],
    ] {
        cfg.sources = ids;
        assert_eq!(g.try_configure(&cfg), Err(Ok(GuardError::InvalidSources)));
    }
    assert_eq!(g.config(), original);
}

#[contract]
struct Broken;

#[contractimpl]
impl Broken {
    pub fn read() -> Result<Quote, GuardError> {
        Err(GuardError::PriceOverflow)
    }
}

#[test]
fn recoverable_feed_failure_only_loses_one_vote() {
    let f = Fixture::new([18; 3]);
    let mut cfg = f.guard().config();
    cfg.sources.set(1, f.env.register(Broken, ()));
    f.set(0, 400, 100);
    f.guard().configure(&cfg);
    f.error(GuardError::InsufficientFresh);
    f.set(2, 404, 100);
    assert_eq!(f.guard().price(), 402);
}

#[test]
fn median_is_the_middle_vote_in_every_order() {
    let f = Fixture::new([18; 3]);
    for prices in [
        [1000, 1001, 1010],
        [1000, 1010, 1001],
        [1001, 1000, 1010],
        [1001, 1010, 1000],
        [1010, 1000, 1001],
        [1010, 1001, 1000],
    ] {
        for (i, price) in prices.into_iter().enumerate() {
            f.set(i as u32, price, 100);
        }
        assert_eq!(f.guard().price(), 1001);
    }
}

#[test]
fn stale_outlier_drops_and_two_votes_still_must_agree() {
    let f = Fixture::new([18; 3]);
    f.set(0, 10_001, 100);
    f.set(1, i128::MAX, 89);
    f.set(2, 10_101, 100);
    assert_eq!(f.guard().price(), 10_051);
    f.set(2, 10_102, 100);
    f.error(GuardError::SpreadExceeded);
}

mod incompatible {
    use super::*;

    #[contract]
    pub struct WrongType;

    #[contractimpl]
    impl WrongType {
        pub fn read() -> u32 {
            5
        }
    }
}

#[test]
fn malformed_quote_cannot_cast_a_vote() {
    let f = Fixture::new([18; 3]);
    let mut cfg = f.guard().config();
    cfg.sources
        .set(2, f.env.register(incompatible::WrongType, ()));
    f.set(0, 5, 100);
    f.guard().configure(&cfg);
    f.error(GuardError::InsufficientFresh);
    f.set(1, 5, 100);
    assert_eq!(f.guard().price(), 5);
}
