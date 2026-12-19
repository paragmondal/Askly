# Askly

Askly is a lightweight, production-ready AI chat assistant built with plain HTML, CSS, vanilla JavaScript, and a Netlify serverless function powered by Google Gemini (`gemini-3.5-flash` / `gemini-3.5-flash-lite`).

## Features

- **Real-time AI chat** with conversation memory (last 20 messages)
- **Markdown rendering** (bold, lists, inline code, fenced code blocks) with HTML escaping to prevent XSS
- **Persistent history** saved in `localStorage` across page refreshes, plus a **New chat** button
- **Resilient error handling**: 12s slow-response notice, 60s `AbortController` timeout, offline/rate-limit/server error banners, and a **Retry** button that never duplicates messages
- **Mobile-first responsive design**: `100dvh` full-height layout, `>= 44px` tap targets, `16px` input font to prevent iOS zoom, safe-area insets, and automatic light/dark mode

## File Structure

- `index.html` — Semantic chat layout, welcome screen, message list (`aria-live`), and input bar
- `style.css` — Mobile-first styles, CSS variables for light/dark mode, and typing animation
- `script.js` — Chat state, `localStorage` persistence, `fetch` + `AbortController`, markdown parser, and UI rendering
- `netlify/functions/chat.js` — Serverless proxy that reads `GEMINI_API_KEY` and calls the Gemini API
- `netlify.toml` — Netlify publish directory and functions configuration
- `.env.example` — Template for local environment variables

## Local Setup

1. Install the Netlify CLI (if not already installed):
   ```bash
   npm install -g netlify-cli
   ```
2. Copy `.env.example` to `.env` and add your Gemini API key:
   ```bash
   cp .env.example .env
   ```
3. Start the local dev server:
   ```bash
   netlify dev
   ```
4. Open `http://localhost:8888` in your browser.

## Deploy to Netlify

1. Push this repository to GitHub, GitLab, or Bitbucket (make sure `.env` is not committed).
2. In the [Netlify dashboard](https://app.netlify.com/), click **Add new site** -> **Import an existing project**.
3. Select your repository. Netlify will auto-detect `netlify.toml` (no build command needed, publish directory `.`, functions directory `netlify/functions`).
4. Before or after deploying, go to **Site configuration** -> **Environment variables** -> **Add a variable**:
   - Key: `GEMINI_API_KEY`
   - Value: your Google Gemini API key
5. Trigger a deploy (**Deploys** -> **Trigger deploy** -> **Deploy site**) so the function picks up the environment variable.
