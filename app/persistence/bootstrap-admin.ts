/** Portable bootstrap policy; values never leave the server. */
type BootstrapConfig = {
  username: string;
  password: string | undefined;
  demoMode: boolean;
  appUrl: string;
  bindHost?: string;
  allowLan?: boolean;
};

function loopbackOnly(appUrl: string): boolean {
  try {
    const url = new URL(appUrl);
    return url.protocol === 'http:' && url.hostname === '127.0.0.1';
  } catch {
    return false;
  }
}

export function isExplicitDemo(config: BootstrapConfig): boolean {
  return config.demoMode && config.username === 'admin' &&
    config.password === 'admin123' && (config.bindHost || '127.0.0.1') === '127.0.0.1' &&
    !config.allowLan && loopbackOnly(config.appUrl);
}

export function portableBootstrapPassword(config: BootstrapConfig): string {
  const password = config.password || '';
  if (!/^[a-z_][a-z0-9_]{2,62}$/.test(config.username) ||
      !/^[A-Za-z0-9._~-]{8,128}$/.test(password) ||
      password.startsWith('replace-local-')) {
    throw new Error('Configure a valid LAB_ADMIN_USERNAME and LAB_ADMIN_PASSWORD in your private .env.local before fresh startup.');
  }
  if (config.demoMode || password === 'admin123') {
    if (!isExplicitDemo(config)) {
      throw new Error('Demo mode requires the explicit admin/admin123 pair and loopback-only deployment.');
    }
  }
  return password;
}
