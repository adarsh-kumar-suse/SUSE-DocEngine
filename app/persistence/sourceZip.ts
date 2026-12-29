import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import type {Repository} from "./repository";
import type {Artifacts} from "./objects";

const MAX_ENTRIES = 3100; // existing DAPS stage allows 1500 media, plus regular images alias
const MAX_BYTES = 192 * 1024 * 1024;
const MAX_MEMBER_BYTES = 128 * 1024 * 1024;
const SHARED = new Map([
  ["adoc/common_docinfo_vars.adoc","adoc/common_docinfo_vars.adoc"],
  ["adoc/common_gfdl1.2_i.adoc","adoc/common_gfdl1.2_i.adoc"],
  ["adoc/common_sbp_legal_notice.adoc","adoc/common_sbp_legal_notice.adoc"],
  ["adoc/common_trd_legal_notice.adoc","adoc/common_trd_legal_notice.adoc"],
  ["media/src/svg/suse.svg","images/src/svg/suse.svg"],
]);
const MEDIA = /^media\/src\/.+\.(?:png|jpe?g|gif|svg|webp|bmp|tiff?|eps|pdf)$/i;
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const unavailable = () => new SourceZipError(409,"No complete final saved source is available. Save the reviewed workspace before downloading.");
const invalid = () => new SourceZipError(409,"The saved source or its dependencies failed integrity checks. Reopen and save the workspace before downloading.");
export class SourceZipError extends Error {
  constructor(readonly status: number,message: string) { super(message); }
}

type Entry = { name: string; bytes: Buffer };
// Portable extraction paths: never emit an absolute path, hidden component,
// drive prefix, reserved Windows name, or names that collide on common filesystems.
function portableName(name: string): string {
  if (name.length > 512 || name !== name.normalize("NFC") || /[\\:\x00-\x1f\x7f<>|?*"]/u.test(name)
      || name.split("/").some(p => !p || p.startsWith(".") || /[. ]$/.test(p) ||
          /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(p)))
    throw invalid();
  return name.toLocaleLowerCase("en-US");
}
function sourceNames(base: unknown): string[] {
  if (typeof base !== "string" || !/^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,179}$/.test(base)) throw invalid();
  return ["DC-"+base,"adoc/"+base+".adoc","adoc/"+base+"-vars.adoc","adoc/"+base+"-docinfo.xml"];
}
function dependencyName(name: string) {
  portableName(name);
  if (!SHARED.has(name) && !MEDIA.test(name)) throw invalid();
}
function verified(bytes: Buffer,digest: unknown): Buffer {
  if (typeof digest !== "string" || sha(bytes) !== digest) throw invalid();
  return bytes;
}
function bytesOf(row: {content?: string; object_id?: string; digest: string; byte_count?: number|string}, jobId: string,objects: Pick<Artifacts,"read">): Buffer {
  const size = row.byte_count == null ? NaN : Number(row.byte_count);
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX_MEMBER_BYTES) throw invalid();
  const bytes = row.object_id ? objects.read(jobId,row.object_id) :
    typeof row.content === "string" ? Buffer.from(row.content,"utf8") : Buffer.alloc(0);
  if (bytes.length !== size) throw invalid();
  return verified(bytes,row.digest);
}
// Copied V6 editions predate a persisted shared-file manifest. The only
// permitted fallback is these exact app-distributed files, not workspace links.
export function packagedShared(name: string,root = path.resolve("common")): Buffer {
  const rel = SHARED.get(name);
  if (!rel || fs.realpathSync(root) !== root || !fs.lstatSync(root).isDirectory()) throw invalid();
  let target = root;
  for (const part of rel.split("/")) {
    target = path.join(target,part);
    if (fs.lstatSync(target).isSymbolicLink()) throw invalid();
  }
  const stat = fs.lstatSync(target);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > MAX_MEMBER_BYTES || fs.realpathSync(target) !== target) throw invalid();
  const fd = fs.openSync(target,fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try { return fs.readFileSync(fd); } finally { fs.closeSync(fd); }
}

const crcTable = Uint32Array.from({length:256},(_,n)=>{
  for (let i=0;i<8;i++) n=(n&1 ? 0xedb88320 : 0) ^ (n>>>1);
  return n>>>0;
});
function crc32(bytes: Buffer) {
  let n = 0xffffffff;
  for (const b of bytes) n = crcTable[(n^b)&255] ^ (n>>>8);
  return (n^0xffffffff)>>>0;
}
// ZIP32 STORE entries are deterministic, UTF-8 and regular files only. No
// executable subprocess, temporary filesystem, ZIP64 or archive traversal.
export function makeSourceZip(entries: Entry[]): Buffer {
  if (!entries.length || entries.length > MAX_ENTRIES) throw invalid();
  let offset=0,total=0;
  const local: Buffer[]=[], central: Buffer[]=[], names=new Set<string>();
  for (const {name,bytes} of [...entries].sort((a,b)=>a.name.localeCompare(b.name,"en-US"))) {
    const fold=portableName(name);
    if (names.has(fold) || bytes.length > MAX_MEMBER_BYTES) throw invalid();
    names.add(fold);
    total += bytes.length;
    if (total > MAX_BYTES) throw new SourceZipError(413,"Saved source ZIP exceeds the 192 MiB safety limit.");
    const label=Buffer.from(name,"utf8"), crc=crc32(bytes);
    const head=Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50);head.writeUInt16LE(20,4);head.writeUInt16LE(0x800,6);
    head.writeUInt16LE(33,12); // DOS date 1980-01-01
    head.writeUInt32LE(crc,14);head.writeUInt32LE(bytes.length,18);head.writeUInt32LE(bytes.length,22);head.writeUInt16LE(label.length,26);
    const info=Buffer.alloc(46);
    info.writeUInt32LE(0x02014b50);info.writeUInt16LE(0x314,4);info.writeUInt16LE(20,6);info.writeUInt16LE(0x800,8);
    info.writeUInt16LE(33,14);info.writeUInt32LE(crc,16);info.writeUInt32LE(bytes.length,20);info.writeUInt32LE(bytes.length,24);
    info.writeUInt16LE(label.length,28);info.writeUInt32LE(0x81a40000,38);info.writeUInt32LE(offset,42);
    local.push(head,label,bytes);central.push(info,label);offset+=head.length+label.length+bytes.length;
  }
  const centralSize=central.reduce((n,b)=>n+b.length,0), end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);
  end.writeUInt32LE(centralSize,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...local,...central,end]);
}

// V6's old Copy Previous path generated a saved-marker from status, which
// users can edit. A copied edition is downloadable only when its immutable
// initial source digests agree with the selected predecessor revision and a
// genuine committed reviewed generation exists in that verified ancestry.
// We never read or export a predecessor's bytes, even if its visible row was removed.
export function provenCopy(db: Pick<Repository,"query">,userId:string,jobId:string): boolean {
  // Bind the eventual origin to the selected copy's own immutable extraction,
  // never its current draft. Otherwise an old completed status plus a newer
  // frozen upload could produce a source ZIP with the wrong image bytes.
  const own=db.query(`SELECT s.extraction_id,e.digest FROM jobs j
    JOIN review_snapshots s ON s.job_id=j.id AND s.id=j.record->>'reviewedSavedCheckpointId'
    JOIN extraction_runs e ON e.job_id=s.job_id AND e.id=s.extraction_id
    WHERE j.id=$1 AND j.owner_id=$2`,jobId,userId).rows[0];
  if(!own||typeof own.digest!=="string"||typeof own.extraction_id!=="string")return false;
  const copyJob=jobId;
  const visited=new Set<string>();
  for(let hop=0;hop<64;hop++) {
    if(visited.has(jobId))return false;
    visited.add(jobId);
    const row=db.query(`SELECT p.job_id AS parent_job,p.creation_mode AS parent_mode,
      (SELECT count(*) FROM saved_sources a JOIN saved_sources b ON a.path=b.path AND a.digest=b.digest
         WHERE a.job_id=c.job_id AND a.version_id=initial.id AND b.job_id=p.job_id AND b.version_id=prior.id) AS matches,
      (SELECT count(*) FROM saved_sources a WHERE a.job_id=c.job_id AND a.version_id=initial.id) AS initial_count,
      (SELECT count(*) FROM saved_sources b WHERE b.job_id=p.job_id AND b.version_id=prior.id) AS prior_count,
      EXISTS(SELECT 1 FROM generation_runs g JOIN pipeline_versions gv
          ON gv.pipeline_id=g.pipeline_id AND gv.id=g.saved_version
        WHERE g.job_id=p.job_id AND g.pipeline_id=pj.pipeline_id AND gv.source_job_id=p.job_id
          AND gv.version_no<=prior.version_no AND g.manifest->>'committed'='true') AS committed,
      (SELECT ex.digest=$3 AND
        NOT EXISTS(SELECT 1 FROM source_files f WHERE f.job_id=g.job_id AND f.stage_id=g.id
          AND f.path LIKE 'media/src/%' AND f.path<>'media/src/svg/suse.svg'
          AND NOT EXISTS(SELECT 1 FROM extraction_assets a JOIN object_refs o ON o.job_id=a.job_id AND o.id=a.object_id
            WHERE a.job_id=$4 AND a.extraction_id=$5 AND a.path=f.path AND o.digest=f.digest AND o.state='available'))
        AND NOT EXISTS(SELECT 1 FROM extraction_assets a LEFT JOIN object_refs o ON o.job_id=a.job_id AND o.id=a.object_id
          WHERE a.job_id=$4 AND a.extraction_id=$5 AND NOT EXISTS(SELECT 1 FROM source_files f WHERE f.job_id=g.job_id
            AND f.stage_id=g.id AND f.path=a.path AND f.digest=o.digest AND o.state='available'))
        FROM generation_runs g JOIN pipeline_versions gv ON gv.pipeline_id=g.pipeline_id AND gv.id=g.saved_version
        JOIN review_snapshots rs ON rs.job_id=g.job_id AND rs.id=g.checkpoint_id
        JOIN extraction_runs ex ON ex.job_id=rs.job_id AND ex.id=rs.extraction_id
        WHERE g.job_id=p.job_id AND g.pipeline_id=pj.pipeline_id AND gv.source_job_id=p.job_id
          AND gv.version_no<=prior.version_no AND g.manifest->>'committed'='true'
        ORDER BY gv.version_no DESC LIMIT 1) AS matching_commit
      FROM personal_pipeline_editions c JOIN jobs cj ON cj.id=c.job_id
      JOIN personal_pipeline_editions p ON p.logical_pipeline_id=c.logical_pipeline_id AND p.edition_no=c.parent_edition_no
      JOIN jobs pj ON pj.id=p.job_id AND pj.owner_id=cj.owner_id AND pj.project_id=cj.project_id
      JOIN LATERAL (SELECT v.id FROM pipeline_versions v WHERE v.pipeline_id=cj.pipeline_id AND
        EXISTS(SELECT 1 FROM saved_sources s WHERE s.job_id=c.job_id AND s.version_id=v.id)
        ORDER BY v.version_no LIMIT 1) initial ON true
      JOIN LATERAL (SELECT v.id,v.version_no FROM pipeline_versions v WHERE v.pipeline_id=pj.pipeline_id AND v.created_at<=c.created_at AND
        EXISTS(SELECT 1 FROM saved_sources s WHERE s.job_id=p.job_id AND s.version_id=v.id)
        ORDER BY v.version_no DESC LIMIT 1) prior ON true
      WHERE c.job_id=$1 AND cj.owner_id=$2 AND c.creation_mode='copy'`,jobId,userId,own.digest,copyJob,own.extraction_id).rows[0];
    if(!row||Number(row.matches)!==4||Number(row.initial_count)!==4||Number(row.prior_count)!==4)return false;
    if(row.committed===true)return row.matching_commit===true;
    if(row.parent_mode!=="copy"||typeof row.parent_job!=="string")return false;
    jobId=row.parent_job;
  }
  return false;
}

export function savedSourceZip(db: Pick<Repository,"query"|"atomic">,objects: Pick<Artifacts,"read">,userId:string,jobId:string,shared=packagedShared) {
  return db.atomic(()=>{
    // Lock the selected job, membership and head for one coherent snapshot.
    // Owner scoping mirrors the existing private studio/API, including for admins.
    const h=db.query(`SELECT j.pipeline_id,w.version_id,v.version_no,j.record->'pipelineWorkspace'->>'documentbase' AS base,
      j.record->>'reviewedSavedCheckpointId' AS checkpoint,j.record->>'reviewedSavedAt' AS saved_at,
      e.edition_no,e.creation_mode FROM jobs j
      JOIN project_members m ON m.project_id=j.project_id AND m.user_id=j.owner_id
      JOIN workspace_heads w ON w.job_id=j.id AND w.pipeline_id=j.pipeline_id
      JOIN pipeline_versions v ON v.id=w.version_id AND v.pipeline_id=w.pipeline_id
      LEFT JOIN personal_pipeline_editions e ON e.job_id=j.id
      WHERE j.id=$1 AND j.owner_id=$2 AND j.removed_at IS NULL AND m.status='active'
        AND m.role IN ('owner','editor','viewer') FOR SHARE OF j,m,w`,jobId,userId).rows[0];
    if (!h) throw new SourceZipError(404,"Saved pipeline not found.");
    if (!h.checkpoint || !h.saved_at) throw unavailable();

    const expected=sourceNames(h.base), entries=new Map<string,Buffer>();
    let size=0;
    const add=(name:string,bytes:Buffer)=>{
      portableName(name);
      if (entries.has(name) || bytes.length>MAX_MEMBER_BYTES) throw invalid();
      size+=bytes.length;
      if (size>MAX_BYTES || entries.size>=MAX_ENTRIES) throw new SourceZipError(413,"Saved source ZIP exceeds safety limits.");
      entries.set(name,bytes);
    };
    const sources=db.query(`SELECT path,content,digest,octet_length(content) AS byte_count FROM saved_sources
      WHERE job_id=$1 AND pipeline_id=$2 AND version_id=$3 ORDER BY path LIMIT 5`,jobId,h.pipeline_id,h.version_id).rows;
    if (sources.length!==expected.length || expected.some(n=>!sources.some(r=>r.path===n))) throw invalid();
    for (const row of sources) add(row.path,bytesOf(row,jobId,objects));

    // Manual edits create later immutable source revisions but do not replace
    // the saved generation's media. Never use current draft/upload state.
    const run=db.query(`SELECT g.id,g.manifest FROM generation_runs g
       JOIN pipeline_versions v ON v.id=g.saved_version AND v.pipeline_id=g.pipeline_id
       WHERE g.job_id=$1 AND g.pipeline_id=$2 AND g.checkpoint_id=$3
         AND v.version_no<=$4 AND v.source_job_id=$1 AND g.manifest->>'committed'='true'
       ORDER BY v.version_no DESC LIMIT 1`,jobId,h.pipeline_id,h.checkpoint,h.version_no).rows[0];
    if (run) {
      // Repository worker returns JSONB fields as serialized text. Existing
      // Reviews.execute parses the same manifest this way; allow object form
      // for alternate test adapters, and reject malformed evidence.
      let manifest: any;
      try { manifest=typeof run.manifest==="string"?JSON.parse(run.manifest):run.manifest; }
      catch { throw invalid(); }
      const deps=manifest?.dependencies;
      if (!deps || typeof deps!=="object" || Array.isArray(deps)) throw invalid();
      const paths=Object.keys(deps);
      if (paths.length>1505) throw invalid();
      for (const name of paths) dependencyName(name);
      const rows=db.query(`SELECT f.path,f.content,f.object_id,f.digest,coalesce(o.size_bytes,octet_length(f.content)) AS byte_count
        FROM source_files f LEFT JOIN object_refs o ON o.job_id=f.job_id AND o.id=f.object_id AND o.state='available'
        WHERE f.job_id=$1 AND f.stage_id=$2 AND f.path=ANY($3::text[]) ORDER BY f.path LIMIT 1506`,jobId,run.id,paths).rows;
      if (rows.length!==paths.length) throw invalid();
      for (const row of rows) {
        dependencyName(row.path);
        if (deps[row.path]!==row.digest) throw invalid();
        add(row.path,bytesOf(row,jobId,objects));
      }
    } else if (h.creation_mode==="copy" && provenCopy(db,userId,jobId)) {
      // An existing V6 copied edition owns its own immutable checkpoint and
      // extraction objects. It does not have a saved generation manifest.
      const copy=db.query("SELECT extraction_id FROM review_snapshots WHERE job_id=$1 AND id=$2",jobId,h.checkpoint).rows[0];
      if (!copy) throw unavailable();
      const rows=db.query(`SELECT a.path,a.object_id,o.digest,o.size_bytes AS byte_count FROM extraction_assets a
        LEFT JOIN object_refs o ON o.job_id=a.job_id AND o.id=a.object_id AND o.state='available'
        WHERE a.job_id=$1 AND a.extraction_id=$2 ORDER BY a.path LIMIT 1501`,jobId,copy.extraction_id).rows;
      if (rows.length>1500) throw invalid();
      for (const row of rows) { dependencyName(row.path); if (SHARED.has(row.path)) throw invalid(); add(row.path,bytesOf(row,jobId,objects)); }
      for (const name of SHARED.keys()) add(name,shared(name));
    } else throw unavailable();

    // Materialize the known images -> media DAPS alias as regular files for
    // Windows/GitHub extraction. Never emit actual symlinks or follow arbitrary
    // filesystem links. Canonical media/src files keep their original paths.
    for (const [name,bytes] of [...entries]) if (name.startsWith("media/src/")) add("images/"+name.slice("media/".length),bytes);
    return {filename:h.base+(h.edition_no?"-v"+h.edition_no:"")+"-source.zip",revision:h.version_id,
      bytes:makeSourceZip([...entries].map(([name,bytes])=>({name,bytes})))};
  });
}
