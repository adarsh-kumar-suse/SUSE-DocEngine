import assert from "node:assert/strict";
import test from "node:test";
import {digest,matchesMigrationChecksum} from "../persistence/db.ts";

test("migration journal accepts LF and legacy Windows CRLF but rejects changed SQL", () => {
  const lf="CREATE TABLE example (id int);\nSELECT 1;\n";
  const crlf=lf.replace(/\n/g,"\r\n");
  assert.equal(matchesMigrationChecksum(lf,digest(crlf)),true);
  assert.equal(matchesMigrationChecksum(crlf,digest(lf)),true);
  assert.equal(matchesMigrationChecksum(lf,digest(lf)),true);
  assert.equal(matchesMigrationChecksum(lf,digest(lf.replace("1","2"))),false);
});
