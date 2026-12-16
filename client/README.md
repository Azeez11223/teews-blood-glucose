# Sweety web app

See the [project setup](../README.md#run-locally) to configure PostgreSQL and the Express API. The React client uses Vite, shadcn/ui, Tailwind CSS v4, Axios, and Recharts.

Run these commands from `client/`:

| Command | Purpose |
| --- | --- |
| `npm ci` | Install locked dependencies |
| `npm run dev` | Start Vite |
| `npm test` | Run reading form and role-based workspace tests in jsdom |
| `npm run lint` | Check React and JavaScript |
| `npm run build` | Build into `dist/` |

`VITE_API_URL` defaults to `http://localhost:5000/api`. Set it in `client/.env` before starting Vite or building.

Shared components live in `src/components/ui`. Theme tokens are in `src/index.css`. The `@` alias resolves to `src/`. To add another shadcn/ui component, run `npx shadcn@latest add <component>` from this directory.
