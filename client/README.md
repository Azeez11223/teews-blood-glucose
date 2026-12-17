# Teews web client

The React client provides separate workspaces for patients, doctors, admins and super admins. It uses Vite, Tailwind CSS, shadcn/ui, Axios and Recharts.

## Start the app

Follow the [local setup guide](../README.md#run-locally) to configure PostgreSQL and Express. Run `npm run dev` from the repository root to start both the API and the client. The launcher sets the API URL automatically.

## Frontend development

Run these commands from `client/`:

| Command | Purpose |
| --- | --- |
| `npm ci` | Install locked dependencies |
| `npm run dev` | Start Vite with a separately running API |
| `npm test` | Test authentication, role-based navigation, chat access and reading forms in jsdom |
| `npm run lint` | Check React and JavaScript |
| `npm run build` | Build into `dist/` |

`VITE_API_URL` defaults to `http://localhost:5000/api`. For a separate API, set it in `client/.env` before starting Vite or building. Docker uses `/api` through nginx. Configure [Google sign-in](../README.md#google-sign-in) on the server.

## Source guide

| Location | Responsibility |
| --- | --- |
| [App.jsx](src/App.jsx) | Session checks, navigation and role-specific workspaces |
| [Authentication](src/components/auth/) | Contact details, email and Google sign-in, password resets, Google Authenticator and recovery codes |
| [Readings](src/components/readings/) and [reports](src/components/reports/) | Reading forms, paginated history, trend comparisons and PDF/CSV downloads |
| [Sharing](src/components/sharing/) and [advice](src/components/advice/) | Health profiles, consultation uploads, doctor search, connection requests, access grants, private chat and follow-ups |
| [Administration](src/components/admin/) | Doctor reviews, read-only glucose records, profile edits, account management, analytics and audit history |
| [API client](src/services/api.js) and [hooks](src/hooks/) | Authenticated requests, session state and data refresh |
| [UI components](src/components/ui/) and [styles](src/index.css) | Shared controls and light and dark themes |
