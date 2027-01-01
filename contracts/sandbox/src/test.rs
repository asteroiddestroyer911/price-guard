use super::*;
use guard::{Config, Guard, GuardClient};
use mock_oracle::MockOracle;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    TryFromVal,
};
use vault::{Outcome, Vault, VaultClient};

fn setup(env: &Env) -> (SandboxClient<'_>, Targets, Address, Address) {
    env.ledger().set_timestamp(5_000);
    let admin = Address::generate(env);
    let id = env.register(Sandbox, (&admin,));
    let feeds = (
        env.register(MockOracle, (&id, 2u32)),
        env.register(MockOracle, (&id, 7u32)),
        env.register(MockOracle, (&id, 8u32)),
    );
    let config = Config {
        sources: vec![env, feeds.0.clone(), feeds.1.clone(), feeds.2.clone()],
        max_age: 600,
        max_spread_bps: 200,
    };
    let guard = env.register(Guard, (&admin, config));
    let vault = env.register(Vault, (&guard,));
    (
        SandboxClient::new(env, &id),
        Targets { feeds, vault },
        guard,
        admin,
    )
}

const NORMAL: (i128, i128, i128) = (10_000, 1_010_000_000, 10_200_000_000);

#[test]
fn open_to_visitors_but_only_admin_can_bind_or_configure() {
    let env = Env::default();
    let (s, t, guard, admin) = setup(&env);
    let visitor = Address::generate(&env);
    let g = GuardClient::new(&env, &guard);
    assert!(s.try_bind(&t).is_err());
    assert!(s.try_set(&visitor, &NORMAL, &false).is_err());
    assert!(s.try_borrow(&visitor).is_err());
    assert!(g.try_configure(&g.config()).is_err());
    env.mock_all_auths();
    assert_eq!(
        s.try_set(&visitor, &NORMAL, &false),
        Err(Ok(SandboxError::NotBound))
    );
    s.bind(&t);
    assert_eq!(env.auths()[0].0, admin);
    assert_eq!(s.try_bind(&t), Err(Ok(SandboxError::AlreadyBound)));
    assert!(matches!(
        s.try_borrow(&visitor),
        Err(Ok(SandboxError::NoScenario))
    ));
    s.set(&visitor, &NORMAL, &false);
    assert_eq!(env.auths()[0].0, visitor);
    s.borrow(&visitor);
    assert_eq!(env.auths()[0].0, visitor);
}

#[test]
fn interleaved_sessions_keep_their_own_quotes_and_original_timestamps() {
    let env = Env::default();
    let (s, t, _, _) = setup(&env);
    env.mock_all_auths();
    s.bind(&t);
    let a = Address::generate(&env);
    let b = Address::generate(&env);
    let decision = |who: &Address| Outcome::try_from_val(&env, &s.borrow(who)).unwrap();
    s.set(&a, &NORMAL, &false);
    s.set(&b, &(NORMAL.0, NORMAL.1, 14_000_000_000), &false);
    assert_eq!(decision(&a), Outcome::Approved(101_000_000_000_000_000_000));
    assert_eq!(decision(&b), Outcome::Rejected(4));
    let stale = s.set(&b, &NORMAL, &true);
    assert_eq!(stale.timestamps, (5000, 4100, 4100));
    assert_eq!(decision(&b), Outcome::Rejected(3));
    env.ledger().set_timestamp(5601);
    assert_eq!(decision(&a), Outcome::Rejected(3));
    assert_eq!(s.set(&a, &NORMAL, &false).timestamps, (5601, 5601, 5601));
    assert_eq!(decision(&a), Outcome::Approved(101_000_000_000_000_000_000));
    assert_eq!(VaultClient::new(&env, &t.vault).borrows(), 2);
}
