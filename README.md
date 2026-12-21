# Intelligent Inventory Management System (IIMS)

A web-based inventory management system for small and medium-sized enterprises
in Malaysia, built as a final-year capstone project.

## Features

- Products, categories and suppliers
- Stock-in, stock-out and adjustment records, with batches and expiry dates
- Delivery orders, with AI reading of delivery notes
- Alerts for low stock, out-of-stock, overstock and expiring products
- Dashboard with charts and an AI summary
- Stock prediction and reorder suggestions
- AI assistant that answers questions about the inventory and prepares changes
  for the owner to confirm
- Excel and PDF exports, and reorder emails prepared in Gmail

## Technology

| Part | Built with |
|---|---|
| Frontend | React 19, Vite, JavaScript, CSS |
| Backend | Python, FastAPI, Motor, Pydantic |
| Database | MongoDB Atlas |
| AI | Google Gemini |

Stock prediction is calculated in `backend/app/forecast.py` and does not use
Gemini. It applies exponential smoothing to the last 90 days of sales.

## Requirements

- Python 3.14
- Node.js 20.19 or later in version 20, or 22.12 or later
- A MongoDB Atlas database
- A Google Gemini API key

## First-time setup

These steps are needed only once on each computer. The commands are for macOS
and Linux. On Windows, use `python` instead of `python3` and
`.venv\Scripts\python` instead of `.venv/bin/python`.

Download the project and open a terminal in the main project folder, which is
the folder that contains `run.py`. Run every command from there.

1. Install the Python packages.

   ```bash
   python3 -m venv .venv
   .venv/bin/python -m pip install -r backend/requirements.txt
   ```

2. Install the frontend packages.

   ```bash
   npm install --prefix frontend
   ```

3. Create the settings files.

   ```bash
   cp backend/.env.example backend/.env
   cp frontend/.env.example frontend/.env
   ```

   In `backend/.env`, replace `username` and `cluster-address` in `MONGODB_URL`
   with the values from your MongoDB Atlas connection string. Leave the word
   `password` as it is, because the next step replaces it.

4. Add the database password and the Gemini key. Each script asks for the value
   and saves it in `backend/.env`.

   ```bash
   .venv/bin/python backend/scripts/set_db_password.py
   .venv/bin/python backend/scripts/set_gemini_key.py
   ```

5. Create the database collections and the owner's account.

   ```bash
   cd backend
   ../.venv/bin/python scripts/init_db.py
   ../.venv/bin/python scripts/set_account.py
   cd ..
   ```

6. Optional. Add the demo data. This replaces the existing categories,
   suppliers, products, movements and alerts.

   ```bash
   cd backend
   ../.venv/bin/python scripts/seed_demo_data.py
   cd ..
   ```

## Running the system

After the first-time setup, only this command is needed each time. Run it from
the main project folder.

```bash
.venv/bin/python run.py
```

This starts the backend and the frontend, and opens http://localhost:5173 in
the browser. The backend runs on http://localhost:8000, with the API
documentation at http://localhost:8000/docs.

Keep the terminal open while using the system. Press Ctrl+C in the terminal to
stop it, and run the same command to start it again. The data is stored in
MongoDB Atlas, so it is still there the next time the system starts.

Do not run `seed_demo_data.py` again unless you want to replace the existing
records with the demo data.

## Common problems

| Problem | Solution |
|---|---|
| Port 8000 or 5173 is already in use | The system is already running. Stop it in the other terminal with Ctrl+C, then start it again |
| The database does not connect | Check the internet connection, and add your current IP address in MongoDB Atlas under Network Access |
| The Python environment or frontend packages are missing | Repeat steps 1 and 2 of the first-time setup |
| The AI features do not answer | Wait a minute and try again. If it continues, run `set_gemini_key.py` again to check the key |
| The password and recovery code are both lost | Run `set_account.py` again to set a new temporary password |

## Signing in

There is one account, for the shop owner, and no sign-up page. The account is
created with `set_account.py` and a temporary password. At the first sign-in,
the owner sets a new password and receives a recovery code. A forgotten
password is reset with the recovery code on the Forgot Password page.

Passwords and recovery codes are stored as salted hashes. The account is locked
for five minutes after five wrong attempts, and a session lasts up to 30 days.

## Tests

```bash
cd backend
../.venv/bin/python -m pytest
```

There are 156 unit tests. They do not need the database or the AI service.

## Project structure

```
run.py                Starts the backend and the frontend
backend/
  app/
    main.py           FastAPI application
    routers/          API endpoints
    models/           Request and response models
    auth.py           Passwords, sessions and account lock
    inventory.py      Stock status and alert rules
    batches.py        Batch and expiry rules
    forecast.py       Stock prediction
    assistant.py      AI assistant answers
    actions.py        Changes prepared by the AI assistant
    summary.py        AI summary on the dashboard
    delivery_scan.py  Reading of delivery notes
    config.py, db.py  Settings and database connection
  scripts/            Database setup, demo data and owner account
  tests/              Unit tests
frontend/
  src/
    pages/            Screens
    components/       Shared interface parts
    context/          Shared data, sign-in and chat
    hooks/, utils/    Sorting, paging, formatting and exports
    api/              Requests to the backend
```
