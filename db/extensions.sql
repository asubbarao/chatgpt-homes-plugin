-- Downloads every extension the two Quack API processes load, once: npm run extensions. Starting them then waits for none.
.bail on
.read db/setup.sql
INSTALL quackapi FROM community;
