import React, { useState, useEffect } from 'react';
import { Palette, CheckCircle2, Moon, Sun, Shield, Github, Key, Save, GitBranch } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import axios from 'axios';

export default function Settings() {
  const [theme, setTheme] = useState(localStorage.getItem('theme') || 'dark-green');
  const [githubToken, setGithubToken] = useState('');
  const [defaultRepo, setDefaultRepo] = useState('');
  const [saved, setSaved] = useState(false);
  const [hasToken,setHasToken]=useState(false);
  const [saveError,setSaveError]=useState(false);
  const [activeTab, setActiveTab] = useState<'appearance' | 'integrations'>('appearance');
  const isLight = theme === 'light-green';
  const panelBg = isLight ? 'bg-white/80 border-suse-pine/20 text-gray-700' : 'bg-[#08120e] border-suse-pine/30 text-white';

  const applyTheme = (themeName: string) => {
    document.documentElement.classList.remove('dark-green', 'light-green');
    document.documentElement.classList.add(themeName === 'light-green' ? 'light-green' : 'dark-green');
  };

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    const loadSettings = async () => {
      try {
        const response = await axios.get('/api/user/settings');
        setHasToken(Boolean(response.data?.hasGithubToken||response.data?.githubToken));
        setDefaultRepo(response.data?.defaultRepo || '');
      } catch {
        setGithubToken('');
        setDefaultRepo('');
      }
    };
    loadSettings();
    localStorage.removeItem('github_token_history');
  }, []);

  const handleSave = async () => {
    localStorage.setItem('theme', theme);
    applyTheme(theme);
    try {
      const {data}=await axios.put('/api/user/settings', { githubToken:githubToken||undefined, defaultRepo });
      setHasToken(Boolean(data.hasGithubToken||data.githubToken));
      setGithubToken('');
      setSaveError(false);
    } catch {setSaveError(true);return;}

    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
  };

  return (
    <div className="settings-page max-w-4xl mx-auto space-y-8">
      <div>
        <h1 className="mb-2">Settings</h1>
        {saveError&&<p role="alert">Settings could not be saved.</p>}
        <p className="text-gray-400 uppercase text-xs tracking-wide">Manage your environment and external connections</p>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-4 border-b border-suse-pine/20 pb-4">
        <button
          onClick={() => setActiveTab('appearance')}
          className={`flex items-center gap-2 px-4 py-2 font-bold uppercase tracking-wide text-xs transition-colors rounded-xl ${activeTab === 'appearance' ? 'bg-suse-pine text-suse-dark' : 'text-gray-400 hover:text-white'}`}
        >
          <Palette size={16} /> Appearance
        </button>
        <button
          onClick={() => setActiveTab('integrations')}
          className={`flex items-center gap-2 px-4 py-2 font-bold uppercase tracking-wide text-xs transition-colors rounded-xl ${activeTab === 'integrations' ? 'bg-suse-pine text-suse-dark' : 'text-gray-400 hover:text-white'}`}
        >
          <GitBranch size={16} /> Integrations
        </button>
      </div>

      <div className="grid gap-6">
        {activeTab === 'appearance' && (
          <div className="suse-card p-8 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center gap-4 mb-8">
              <div className="p-3 bg-white/5 rounded-2xl">
                <Palette size={32} className="text-suse-pine" />
              </div>
              <div>
                <h2>Theme Selection</h2>
                <p className="text-sm text-gray-400">Choose between dark green and light green themes.</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <button 
                onClick={() => setTheme('dark-green')}
                className={`p-6 rounded-xl border flex flex-col items-center gap-3 transition-all ${
                  theme === 'dark-green' 
                    ? 'bg-suse-pine/10 border-suse-pine text-suse-pine shadow-[0_0_15px_rgba(48,186,120,0.2)]' 
                    : 'bg-white/5 border-white/10 text-gray-400 hover:bg-white/10'
                }`}
              >
                <Moon size={24} />
                <span className="font-bold">Dark Green</span>
              </button>
              <button 
                onClick={() => setTheme('light-green')}
                className={`p-6 rounded-xl border flex flex-col items-center gap-3 transition-all ${
                  theme === 'light-green' 
                    ? 'bg-suse-pine/10 border-suse-pine text-suse-pine shadow-[0_0_15px_rgba(48,186,120,0.2)]' 
                    : 'bg-white/5 border-white/10 text-gray-400 hover:bg-white/10'
                }`}
              >
                <Sun size={24} />
                <span className="font-bold">Light Green</span>
              </button>
            </div>
          </div>
        )}

        {activeTab === 'integrations' && (
          <div className="animate-in fade-in zoom-in-95 duration-200 space-y-6">
            <div className="suse-card p-8">
              <div className="flex items-center gap-4 mb-8">
                <div className="p-3 bg-white/5 rounded-2xl">
                  <Github size={32} className="text-suse-pine" />
                </div>
                <div>
                  <h2>GitHub Automation</h2>
                  <p className="text-sm text-gray-400">Provide a Personal Access Token (PAT) with repo permissions to sync your document.</p>
                </div>
              </div>

              <div className="space-y-6">
                <div className="space-y-2">
                  <label className="text-xs text-suse-pine font-bold uppercase tracking-wide px-1 flex items-center gap-2">
                    <Key size={12} /> Personal Access Token
                  </label>
                  <input 
                    type="password" 
                    value={githubToken}
                    onChange={(e) => setGithubToken(e.target.value)}
                    autoComplete="new-password" placeholder={hasToken?"Token stored. Enter a replacement to change it.":"Personal access token"}
                    className={`w-full border rounded-xl px-4 py-3 focus:outline-none focus:border-suse-pine transition-all ${panelBg}`}
                  />
                  <p className="text-xs text-gray-500 italic px-1">
                    Token is saved for your authenticated user profile and used as your default GitHub credential.
                  </p>
                </div>
                
                <div className="space-y-2">
                  <label className="text-xs text-suse-pine font-bold uppercase tracking-wide px-1 flex items-center gap-2">
                    <Github size={12} /> Default Sync Repository
                  </label>
                  <input 
                    type="text" 
                    value={defaultRepo}
                    onChange={(e) => setDefaultRepo(e.target.value)}
                    placeholder="suse/documentation-project"
                    className={`w-full border rounded-xl px-4 py-3 focus:outline-none focus:border-suse-pine transition-all ${panelBg}`}
                  />
                </div>
              </div>
            </div>

            <div className="suse-card p-6 border-l-4 border-l-suse-pine">
              <div className="flex items-start gap-4">
                <Shield className="text-suse-pine shrink-0" size={24} />
                <div className="space-y-1">
                  <h3 className="text-white">Security Protocol</h3>
                  <p className="text-sm text-gray-400 leading-relaxed">
                    Project creation requires a repository and starts prefilled from your default repo. Shared projects continue using the project owner repo configuration.
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="flex justify-end gap-4 mt-4">
          <AnimatePresence>
            {saved && (
              <motion.div 
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0 }}
                className="flex items-center gap-2 text-suse-pine text-sm font-bold uppercase tracking-wide"
              >
                <CheckCircle2 size={18} />
                Saved
              </motion.div>
            )}
          </AnimatePresence>
          <button 
            onClick={handleSave}
            className="flex items-center gap-2 px-10 py-3 rounded-xl font-bold uppercase tracking-wide text-suse-dark bg-suse-pine hover:bg-[#259b62] hover:shadow-[0_0_20px_rgba(48,186,120,0.4)] transition-all active:scale-95"
          >
            <Save size={18} />
            Commit Configuration
          </button>
        </div>
      </div>
    </div>
  );
}
