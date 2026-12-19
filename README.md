# screenit

Mobile-first film discovery, streaming, and independent cinema distribution platform by **Alec Gomani**.

## Running Locally

1. Install dependencies (Node.js 22+ recommended):
   ```bash
   npm install
   ```
2. Optional: copy `.env.example` to `.env` and set `ADMIN_PASSCODE` if you want a preset administrator passcode.
3. Start the development server:
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000`.
4. Production build & run:
   ```bash
   npm run build
   npm start
   ```

## Demo Accounts
- **Viewer**: `viewer@screenit.demo` / `demo1234`
- **Distributor**: `creator@screenit.demo` / `demo1234`
- **Admin**: Claim on first run under **Settings -> Platform Administration -> Admin Sign-In**, or set `ADMIN_PASSCODE` in `.env`.
