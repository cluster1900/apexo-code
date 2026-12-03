# RULE-20261203-001 Inherited Git config in permission review tests

- **Scope** covers local unit and HTTP test runs that exercise automatic permission review, including the full Apexo suite.
- **MUST** clear inherited `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_<n>`, and `GIT_CONFIG_VALUE_<n>` from the launched test process when the desktop shell injects them. The tests can still supply their own Git environment to exercise manual approval.
- **Verification** runs the affected test batch in the cleaned subprocess and checks the actual permission review assertions.
- **Source** [BUG-20261202-013](../testing/test-stability/permission-review-git-environment.md) records three independent runs with the same inherited overrides.
