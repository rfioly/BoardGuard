BoardGuard: two-page resistor-value validation fixture
Own original test project; uses a hand-authored generic two-pin IEC resistor shape, not vendor library assets. No PCB or full divider circuit is supplied.
Open one boardguard-divider.eprj3 from a working copy in JLCEDA Pro 4.1.128+ and keep the neighboring sch/ directory.
Baseline T0 / unchanged T2: P1 R1=1kOhm, P2 R2=10kOhm.
T1: both required changes, R1=2kOhm and R2=4.7kOhm, made through the official editor CLI.
T3: R1=2kOhm only, made through the official editor CLI.
T4: controlled fault injection from T1, omitting P2 and its manifest entry; not an accidental missing-page production example.
Expected BoardGuard required-value checks against T0: Policy P only authorizes R1, so T1 blocks, T2 blocks, T3 passes and T4 needs review. Policy Q explicitly requires R1=2kOhm and R2=4.7kOhm, so the very same T1 passes. See CASE-MATRIX.md.
Scope: private local test; no EDA cloud project, account data or third-party project included. SHA256.json documents all fixture bytes.
