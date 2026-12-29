/** Explicit opt-in for trusted private-network lab use; no public exposure. */
import { portableBootstrapPassword } from "./bootstrap-admin";

type Env = Readonly<Record<string,string|undefined>>;
const invalid = (message: string): never => { throw Error("Portable network configuration: " + message); };

function rfc1918(host: string): boolean {
  if (!/^(?:0|[1-9][0-9]{0,2})(?:\.(?:0|[1-9][0-9]{0,2})){3}$/.test(host)) return false;
  const a = host.split(".").map(Number);
  return a.every(n=>n<=255) && (a[0]===10 || a[0]===172 && a[1]>=16 && a[1]<=31 || a[0]===192 && a[1]===168);
}

function lanSecret(value: string|undefined,min: number): boolean {
  return typeof value==="string" && value.length>=min && value.length<=128 &&
    /^[A-Za-z0-9._~-]+$/.test(value) && !value.startsWith("replace-local-") &&
    /[A-Za-z]/.test(value) && /[0-9._~-]/.test(value);
}

export function lanAccountPassword(password: string): boolean {
  // Protect local sign-in on opt-in LAN without changing loopback account
  // behavior or silently rotating hashes.
  return password.length>=16 && password.length<=512 && !password.startsWith("replace-local-");
}

export function validatePortableNetwork(env: Env) {
  const bind=env.APP_BIND_HOST || "127.0.0.1";
  const opt=env.LAB_ALLOW_LAN || "false";
  const demo=env.LAB_DEMO_MODE || "false";
  if (opt!=="true" && opt!=="false") invalid("LAB_ALLOW_LAN must be true or false.");
  if (demo!=="true" && demo!=="false") invalid("LAB_DEMO_MODE must be true or false.");
  if (bind!=="127.0.0.1" && bind!=="0.0.0.0") invalid("APP_BIND_HOST must be 127.0.0.1 or 0.0.0.0.");
  let url: URL;
  try { url=new URL(env.APP_URL || ""); } catch { return invalid("APP_URL must be set by the portable Compose configuration."); }
  const host=env.APP_HOST || url.hostname;
  const port=env.APP_PORT || url.port;
  if (!/^[1-9][0-9]{3,4}$/.test(port) || Number(port)<1024 || Number(port)>65535 ||
      url.protocol!=="http:" || url.hostname!==host || url.port!==port ||
      url.username || url.password || url.pathname!=="/" || url.search || url.hash ||
      url.origin!=="http://"+host+":"+port || env.APP_URL!==url.origin) {
    invalid("APP_HOST/APP_PORT and APP_URL must describe one exact HTTP authority, without a path or credentials.");
  }
  if (bind==="127.0.0.1") {
    if (opt!=="false" || host!=="127.0.0.1") invalid("Loopback mode requires APP_HOST=127.0.0.1 and LAB_ALLOW_LAN=false.");
    return {lan:false,bind,host,port};
  }
  if (opt!=="true" || demo!=="false" || !rfc1918(host))
    invalid("All-interface publishing requires LAB_ALLOW_LAN=true, LAB_DEMO_MODE=false and an actual RFC1918 private IPv4 APP_HOST.");
  if (env.CORS_ORIGINS!==url.origin) invalid("LAN CORS_ORIGINS must equal the exact APP_URL.");
  const password=portableBootstrapPassword({username:env.SUPER_ADMIN_USERNAME || "",password:env.SUPER_ADMIN_PASSWORD,
    demoMode:false,appUrl:url.origin,bindHost:bind,allowLan:true});
  let databasePassword: string;
  try { databasePassword=decodeURIComponent(new URL(env.DATABASE_URL || "").password); }
  catch { return invalid("Configure the independent private app database credential."); }
  const secrets=[password,databasePassword,env.S3_SECRET_KEY,env.DAPS_RENDER_TOKEN];
  if (!secrets.every((value,index)=>lanSecret(value,index===3?32:24)) || new Set(secrets).size!==secrets.length)
    invalid("LAN mode requires distinct, non-placeholder URL-safe human, DB, MinIO and DAPS secrets (24+ characters; DAPS 32+).");
  return {lan:true,bind,host,port};
}