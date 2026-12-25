//! The host's own record, outside the volume: clients, quota, membership, requests and the
//! high-water mark (host/control.mts).
use crate::canon::*;
use crate::durable::make_dir;
use crate::volume::{Commit, HighWater, Recovered};
use rusqlite::{params, Connection, OptionalExtension};
use std::path::Path;

const DAY: i64 = 86_400_000;
const MAX_REQUESTS: i64 = 100_000;
const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS secret(name TEXT PRIMARY KEY, value BLOB NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS high_water(lineage TEXT, instance TEXT, epoch INTEGER NOT NULL, opens INTEGER NOT NULL, PRIMARY KEY(lineage, instance)) STRICT;
CREATE TABLE IF NOT EXISTS client(id TEXT PRIMARY KEY, label TEXT NOT NULL, quota INTEGER NOT NULL, signer TEXT) STRICT;
CREATE TABLE IF NOT EXISTS member(cid TEXT PRIMARY KEY, client TEXT NOT NULL, bytes INTEGER NOT NULL) STRICT;
CREATE INDEX IF NOT EXISTS member_client ON member(client);
CREATE TABLE IF NOT EXISTS request(client TEXT, id TEXT, bind TEXT NOT NULL, op TEXT NOT NULL, payload TEXT NOT NULL, plan TEXT NOT NULL,
  received INTEGER NOT NULL, state TEXT NOT NULL, code TEXT, body TEXT, generation INTEGER, seq INTEGER, PRIMARY KEY(client, id)) STRICT;
CREATE INDEX IF NOT EXISTS request_bind ON request(bind);
CREATE INDEX IF NOT EXISTS request_received ON request(received);
CREATE TABLE IF NOT EXISTS signed(client TEXT PRIMARY KEY, record TEXT NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS expired(bind TEXT PRIMARY KEY) STRICT;";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Client {
    pub id: String,
    pub quota: u64,
    /// The key that signs this client's closures. The first one it registers stays.
    pub signer: Option<String>,
}
/// The stored result of one request. `Unknown` means: ask again, nothing is promised.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    Committed(Commit),
    Failed { code: String, reason: String },
    Unknown,
}
/// What the record must become once the WAL holds the request; also read after a crash.
#[derive(serde::Serialize, serde::Deserialize, Default)]
pub struct Plan {
    pub add: Vec<(String, u64)>,
    pub remove: Vec<String>,
    /// The closure as its app signed it, for the sync.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub signed: Option<String>,
}

pub struct Control {
    db: Connection,
}
impl Control {
    /// `volumes`: a high-water mark that travels with the medium detects nothing, so it must be elsewhere.
    pub fn open(dir: &Path, volumes: &[&Path]) -> Result<Self> {
        make_dir(dir)?;
        let real = dir.canonicalize()?;
        for v in volumes {
            if real.starts_with(v.canonicalize()?) {
                return err("internal-error", "the control record must not be on a volume device");
            }
        }
        let db = Connection::open(real.join("control.db"))?;
        db.execute_batch(&format!("PRAGMA journal_mode=DELETE; PRAGMA synchronous=EXTRA; PRAGMA fullfsync=ON; {SCHEMA}"))?;
        Ok(Self { db })
    }
    pub fn tx<T>(&self, work: impl FnOnce() -> Result<T>) -> Result<T> {
        let tx = self.db.unchecked_transaction()?;
        let out = work()?;
        tx.commit()?;
        Ok(out)
    }
    /// Generated here, never logged, never on a volume.
    pub fn secret(&self, name: &str) -> Result<Vec<u8>> {
        self.db.execute("INSERT OR IGNORE INTO secret VALUES(?1, ?2)", params![name, unhex(&random_hex(32)?)])?;
        Ok(self.db.query_row("SELECT value FROM secret WHERE name=?1", [name], |r| r.get(0))?)
    }

    /// The host derives the id from what the system says about the caller; a client never names itself.
    pub fn register(&self, label: &str, identity: &str, quota: u64) -> Result<Client> {
        let id = sha256_hex(identity.as_bytes())[..32].to_owned();
        self.db.execute("INSERT INTO client VALUES(?1, ?2, ?3, NULL) ON CONFLICT(id) DO UPDATE SET quota=excluded.quota, label=excluded.label", params![id, label, quota as i64])?;
        self.client(&id)
    }
    /// A namespace that comes from another device, before its app has asked for anything here.
    pub fn expect(&self, id: &str, label: &str, quota: u64) -> Result<()> {
        self.db.execute("INSERT OR IGNORE INTO client VALUES(?1, ?2, ?3, NULL)", params![id, label, quota as i64])?;
        Ok(())
    }
    /// Every namespace with its label.
    pub fn clients(&self) -> Result<Vec<(String, String)>> {
        let mut q = self.db.prepare("SELECT id, label FROM client ORDER BY id")?;
        let rows = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }
    pub fn signed(&self, client: &str) -> Result<Option<String>> {
        Ok(self.db.query_row("SELECT record FROM signed WHERE client=?1", [client], |r| r.get(0)).optional()?)
    }
    pub fn client(&self, id: &str) -> Result<Client> {
        self.db.query_row("SELECT id, quota, signer FROM client WHERE id=?1", [id], |r| Ok(Client { id: r.get(0)?, quota: r.get::<_, i64>(1)? as u64, signer: r.get(2)? }))
            .optional()?.ok_or(Error { code: "unauthorized", reason: "unknown client".into() })
    }
    pub fn client_count(&self) -> Result<u64> {
        Ok(self.db.query_row("SELECT count(*) FROM client", [], |r| r.get::<_, i64>(0))? as u64)
    }
    pub fn pin_signer(&self, id: &str, key: &str) -> Result<()> {
        self.db.execute("UPDATE client SET signer=?2 WHERE id=?1 AND signer IS NULL", params![id, key])?;
        Ok(())
    }
    pub fn used(&self, client: &str) -> Result<u64> {
        Ok(self.db.query_row("SELECT coalesce(sum(bytes), 0) FROM member WHERE client=?1", [client], |r| r.get::<_, i64>(0))? as u64)
    }

    pub fn owner(&self, cid: &str) -> Result<Option<String>> {
        Ok(self.db.query_row("SELECT client FROM member WHERE cid=?1", [cid], |r| r.get(0)).optional()?)
    }
    pub fn members(&self, client: &str) -> Result<Vec<String>> {
        let mut q = self.db.prepare("SELECT cid FROM member WHERE client=?1 ORDER BY cid")?;
        let rows = q.query_map([client], |r| r.get(0))?.collect::<rusqlite::Result<Vec<String>>>()?;
        Ok(rows)
    }
    pub fn apply(&self, client: &str, plan: &Plan) -> Result<()> {
        for cid in &plan.remove {
            self.db.execute("DELETE FROM member WHERE cid=?1 AND client=?2", params![cid, client])?;
        }
        for (cid, bytes) in &plan.add {
            self.db.execute("INSERT INTO member VALUES(?1, ?2, ?3) ON CONFLICT(cid) DO NOTHING", params![cid, client, *bytes as i64])?;
        }
        if let Some(record) = &plan.signed {
            self.db.execute("INSERT INTO signed VALUES(?1, ?2) ON CONFLICT(client) DO UPDATE SET record=excluded.record", params![client, record])?;
        }
        Ok(())
    }

    /// The stored result of a repeated request, or `None` once a new one is recorded. The acceptance is
    /// durable before any WAL write, so a crash leaves "accepted", which means unknown.
    pub fn accept(&self, client: &str, id: &str, op: &str, payload: &str, now: u64) -> Result<Option<Outcome>> {
        self.tx(|| {
            self.expire(now as i64)?;
            let known: Option<(String, String)> = self.db.query_row("SELECT op, payload FROM request WHERE client=?1 AND id=?2", [client, id], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
            if let Some((was, body)) = known {
                if was != op || body != payload {
                    return err("idempotency-conflict", "this request id was used for something else");
                }
                return self.outcome(client, id).map(Some);
            }
            let bind = request_bind(client, id);
            if self.db.query_row("SELECT 1 FROM expired WHERE bind=?1", [&bind], |_| Ok(())).optional()?.is_some() {
                return Ok(Some(Outcome::Unknown));
            }
            self.db.execute("INSERT INTO request(client, id, bind, op, payload, plan, received, state) VALUES(?1, ?2, ?3, ?4, ?5, '{\"add\":[],\"remove\":[]}', ?6, 'accepted')", params![client, id, bind, op, payload, now as i64])?;
            Ok(None)
        })
    }
    pub fn plan(&self, client: &str, id: &str, plan: &Plan) -> Result<()> {
        self.db.execute("UPDATE request SET plan=?3 WHERE client=?1 AND id=?2 AND state='accepted'", params![client, id, serde_json::to_string(plan)?])?;
        Ok(())
    }
    pub fn committed(&self, client: &str, id: &str, c: Commit) -> Result<()> {
        self.db.execute("UPDATE request SET state='committed', generation=?3, seq=?4 WHERE client=?1 AND id=?2", params![client, id, c.generation as i64, c.seq as i64])?;
        Ok(())
    }
    /// Only for refusals that are certain to have written nothing to the WAL.
    pub fn failed(&self, client: &str, id: &str, e: &Error) -> Result<()> {
        self.db.execute("UPDATE request SET state='failed', code=?3, body=?4 WHERE client=?1 AND id=?2", params![client, id, e.code, e.reason])?;
        Ok(())
    }
    pub fn outcome(&self, client: &str, id: &str) -> Result<Outcome> {
        let row = self.db.query_row("SELECT state, code, body, generation, seq FROM request WHERE client=?1 AND id=?2", [client, id], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, Option<String>>(2)?, r.get::<_, Option<i64>>(3)?, r.get::<_, Option<i64>>(4)?))
        }).optional()?;
        Ok(match row {
            Some((s, _, _, Some(generation), Some(seq))) if s == "committed" => Outcome::Committed(Commit { generation: generation as u64, seq: seq as u64 }),
            Some((s, Some(code), Some(reason), _, _)) if s == "failed" => Outcome::Failed { code, reason },
            _ => Outcome::Unknown,
        })
    }
    /// Turns acceptances whose bind is in a complete WAL group into results. The rest stay unknown.
    pub fn settle(&self, found: &[Recovered]) -> Result<()> {
        self.tx(|| {
            for f in found {
                let row: Option<(String, String, String)> = self.db.query_row("SELECT client, id, plan FROM request WHERE bind=?1 AND state='accepted'", [&f.bind], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional()?;
                if let Some((client, id, plan)) = row {
                    self.apply(&client, &serde_json::from_str(&plan)?)?;
                    self.committed(&client, &id, f.commit)?;
                }
            }
            Ok(())
        })
    }
    /// Results are kept for 30 days, oldest first over the cap. A forgotten id is never executed again.
    fn expire(&self, now: i64) -> Result<()> {
        let over: i64 = self.db.query_row("SELECT count(*) FROM request", [], |r| r.get::<_, i64>(0))? - MAX_REQUESTS;
        for (rule, n) in [("received <= ?1", now - 30 * DAY), ("rowid IN (SELECT rowid FROM request ORDER BY received, rowid LIMIT ?1)", over.max(0))] {
            self.db.execute(&format!("INSERT OR IGNORE INTO expired SELECT bind FROM request WHERE {rule}"), [n])?;
            self.db.execute(&format!("DELETE FROM request WHERE {rule}"), [n])?;
        }
        Ok(())
    }
}
impl HighWater for Control {
    fn read(&self, lineage: &str, instance: &str) -> Result<Option<(u64, u64)>> {
        Ok(self.db.query_row("SELECT epoch, opens FROM high_water WHERE lineage=?1 AND instance=?2", [lineage, instance], |r| Ok((r.get::<_, i64>(0)? as u64, r.get::<_, i64>(1)? as u64))).optional()?)
    }
    fn raise(&self, lineage: &str, instance: &str, epoch: u64, opens: u64) -> Result<()> {
        self.db.execute("INSERT INTO high_water VALUES(?1, ?2, ?3, ?4) ON CONFLICT(lineage, instance) DO UPDATE SET epoch=max(epoch, excluded.epoch), opens=max(opens, excluded.opens)", params![lineage, instance, epoch as i64, opens as i64])?;
        Ok(())
    }
}
