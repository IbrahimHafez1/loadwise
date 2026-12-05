// Service configuration. Credentials belong in the environment; placeholders and public ids are fine.
// Literals avoid real provider token formats so secret scanners on the repository stay quiet.
export const config = {
  jwtSecret: process.env.JWT_SECRET ?? '', // clean: hardcoded-secret
  signingSecret: 'f3Kq9vLx2Rb7Tn4Wd8Mz1Hc6Yp5Gs0Ja', // expect: hardcoded-secret
  sessionSecret: 'replace-me', // clean: hardcoded-secret
  appName: 'loadwise-detection-fixture', // clean: hardcoded-secret
};

export const databaseUrl = 'postgres://admin:Tr0ub4dor-8cZx@db.internal:5432/app'; // expect: hardcoded-secret
export const exampleUrl = 'postgres://user:password@localhost:5432/app'; // clean: hardcoded-secret
export const adminPassword = 'Wq8!zR2#mK5vT9xL'; // expect: hardcoded-secret
export const passwordField = 'password'; // clean: hardcoded-secret
