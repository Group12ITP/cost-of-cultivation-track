# Set up COC Connect from a new clone

Use Docker Compose for an app and database managed together, or follow the native Windows setup for an existing MySQL server. Both paths start a new workspace where you create the first administrator.

## 1. Clone the repository

Install Git, then run these commands in PowerShell or your terminal. If GitHub requests access, sign in with your account and check that it has access to the organization repository. [GitHub HTTPS authentication](https://docs.github.com/en/get-started/git-basics/caching-your-github-credentials-in-git)

```text
git clone https://github.com/Group12ITP/cost-of-cultivation-track.git
cd cost-of-cultivation-track
```

Create the local configuration file.

```powershell
Copy-Item .env.example .env
notepad .env
```

On macOS or Linux, use `cp .env.example .env` and open the copy in your editor. Keep the new passwords in your own `.env` file.

## 2A. Start with Docker Compose

1. Install and open Docker Desktop. Confirm that `docker compose version` works. [Docker Compose installation](https://docs.docker.com/compose/install/)
2. In `.env`, choose two different strong values for `MYSQL_PASSWORD` and `MYSQL_ROOT_PASSWORD`. Keep `MYSQL_DATABASE=coc` and `MYSQL_USER=coc` for the standard setup.
3. Build and start the services.

   ```text
   docker compose up --build -d
   docker compose ps
   docker compose logs app
   ```

4. Wait for the app to start. The MySQL service creates the database and dedicated app user on its first start, and the app applies the Alembic schema. The database is tied to the Compose volume. [MySQL container initialization](https://dev.mysql.com/doc/refman/8.4/en/docker-mysql-more-topics.html)

Use `docker compose stop` when finished and `docker compose up -d` to resume. If local port 8000 is busy, set `COC_PORT=8001` in `.env` and use that port in the browser. Keep the original database credentials after initialization or rotate them in MySQL before changing the file.

## 2B. Start natively on Windows

1. Install Python 3.13 and MySQL Server 8.4, or use an existing MySQL 8.0.17-or-newer server. Start the MySQL Windows service. Open MySQL Workbench as a MySQL administrator or use the MySQL client.
2. Run this SQL once. Replace `REPLACE_WITH_A_STRONG_PASSWORD` with a new password for the app account. Use a different database and account name if your computer already has a `coc` installation. [MySQL account creation](https://dev.mysql.com/doc/refman/8.4/en/create-user.html)

   ```sql
   CREATE DATABASE coc CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin;
   CREATE USER 'coc'@'127.0.0.1' IDENTIFIED BY 'REPLACE_WITH_A_STRONG_PASSWORD';
   GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, DROP, REFERENCES
     ON coc.* TO 'coc'@'127.0.0.1';
   ```

3. In `.env`, set `MYSQL_PASSWORD` to the password you chose. Set `MYSQL_HOST=127.0.0.1` and `MYSQL_PORT=3306` unless your server uses a different port. Match `MYSQL_DATABASE` and `MYSQL_USER` to the names in your SQL. The Docker root-password setting can stay blank.
4. From the repository root, install the dependencies and apply the database schema.

   ```powershell
   py -3.13 -m venv .venv
   .\.venv\Scripts\python.exe -m pip install -r requirements.txt
   .\.venv\Scripts\python.exe -m alembic upgrade head
   .\start-local.ps1
   ```

   Keep the PowerShell window open while the app runs. If script execution is disabled, launch Uvicorn directly from the same directory.

   ```powershell
   .\.venv\Scripts\python.exe -m uvicorn coc_connect.app:app --host 127.0.0.1 --port 8000
   ```

   Use `.\start-local.ps1 -WebPort 8001` when 8000 is already taken. A native MySQL server should have enough packet capacity for workbook snapshots and previews. The Docker configuration uses 128 MB.

## 3. Create the first administrator

1. Find **First administrator setup** in the app terminal or in `docker compose logs app`.
2. Open the full local URL it prints, including the `#setup=…` fragment. Create a username and a password with at least 12 characters.
3. Sign in at [http://127.0.0.1:8000](http://127.0.0.1:8000/), or at the port you chose.

An existing MySQL workspace keeps its existing accounts. For a terminal-based setup, run `docker compose exec app python -m coc_connect.app create-admin YOUR_USERNAME` in Docker, or `.\.venv\Scripts\python.exe -m coc_connect.app create-admin YOUR_USERNAME` on Windows. The command prompts for the password.

## 4. Import and verify the data

1. Obtain the workbook from the project owner through the team's approved sharing method. The operational file and the team's database are local inputs.
2. Open **Data Synchronization → Upload workbook**, select the XLSX file, then select **Inspect**. Alternatively, place the file at `data/imports/COC 2026 Filed Programme.xlsx` and select **Preview supplied workbook** in an empty Overview. The native installation also accepts a `COC_WORKBOOK_PATH` override in `.env`.
3. Inspect **Worksheet coverage**, **Timeline review**, and **Validation**. Select **Approve import** and confirm.
4. Switch between **2026 Yala** and **2025/26 Maha** in Overview. The approved project workbook should show **27 completed and 13 not completed** for Yala and **43 completed** for Maha. Open Programme Planner and jump to **February 2027** to check the 30 reconciled Yala activities on February 1.
5. Use **Administration** to create separate staff accounts with the roles they need. [Workbook coverage and office workflows](WORKBOOK_COVERAGE.md)

To explore an empty setup before obtaining the workbook, use **Field Programmes → New programme** and update its status in **Progress Tracker**.

## 5. Run checks and take backups

Install the development dependencies and run the backend suite.

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m pytest -q
```

The tests that check workbook values use the authorized local input and skip when it is absent. For browser checks, install Node.js, then run `npm install --no-save --package-lock=false playwright` and `npx playwright install chromium`. With the workbook available, run `.\.venv\Scripts\python.exe tests/run_browser.py`. Use an isolated empty schema when setting the optional MySQL test connection variables `COC_EMPTY_TEST_DATABASE` or `COC_EMPTY_BROWSER_DATABASE`.

Back up MySQL with `mysqldump --single-transaction --no-tablespaces --hex-blob` using your MySQL backup credentials. Restore into a separate schema to check recovery. To transfer an older COC Connect SQLite workspace, make a consistent copy of the SQLite file, configure an empty MySQL schema in `.env`, and run `.\.venv\Scripts\python.exe -m scripts.migrate_legacy PATH_TO_SQLITE_BACKUP` before the first app launch.

## If startup fails

| Symptom | Check |
| --- | --- |
| GitHub reports that the repository is unavailable | Sign in with the GitHub account that has access to the project. |
| Docker cannot connect to its engine | Open Docker Desktop and wait for the engine to start. |
| MySQL says access denied or connection refused | Check the MySQL service, the selected host and port, and the local user's password. In Docker, inspect `docker compose logs db` and `docker compose logs app`. |
| The first administrator link is missing | Check the startup logs and whether the MySQL workspace already has an account. |
| The Overview has zero programme records | Open Data Synchronization and approve the workbook preview for the season you are viewing. |
