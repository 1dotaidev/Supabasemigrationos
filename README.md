# ⚡ SupaMigrate

**Migrate your entire Supabase Cloud project to self-hosted in minutes.**

Database, functions, storage, edge functions — fully automated with two migration paths.

## Two Migration Options

### Option 1: Agent + Dashboard
Install a lightweight agent on your server for real-time monitoring, Docker health checks, one-click migration, live logs, and abort/retry controls.

### Option 2: Script Generator
Paste credentials in your browser, get a complete bash migration script to inspect, audit, and run on your own machine. Zero install required.

---

## Deploy to Netlify

### Option A: One-Click Deploy
1. Push this repo to GitHub/GitLab
2. Go to [app.netlify.com](https://app.netlify.com)
3. Click **"Add new site" → "Import an existing project"**
4. Connect your repo
5. Netlify auto-detects `netlify.toml` — just click **Deploy**

### Option B: Netlify CLI
```bash
# Install Netlify CLI
npm i -g netlify-cli

# Login
netlify login

# Deploy (from project root)
netlify deploy --prod
```

### Option C: Manual Deploy (Drag & Drop)
```bash
# Build locally
npm install
npm run build

# Drag the `dist/` folder to netlify.com/drop
```

---

## Local Development

```bash
npm install
npm run dev        # → http://localhost:5173
npm run build      # → dist/
npm run preview    # Preview production build
```

## Tech Stack
- **React 18** + **Vite 6**
- CSS-in-JS (zero external CSS libraries)
- Google Fonts: Outfit + IBM Plex Mono
- Zero runtime dependencies beyond React

## Security
- **Agent Mode**: Credentials stored on YOUR server only. Dashboard sends commands over encrypted API.
- **Script Mode**: Credentials never leave your browser. Script runs 100% on your machine.

## License
MIT
